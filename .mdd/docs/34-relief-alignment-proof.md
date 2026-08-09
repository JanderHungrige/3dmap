---
id: 34-relief-alignment-proof
title: Relief alignment proof — the mirrored map the initiative predicted
edition: 3dmap2
initiative: rayshader-relief
wave: rayshader-relief-wave-3
wave_status: complete
depends_on: [33-relief-texture-pipeline, 30-heightmap-export, 21-relief-render-script]
relates: [20-heightmap-codec, 21-relief-render-script, 30-heightmap-export, 33-relief-texture-pipeline]
source_files:
  - scripts/r/heightmap.R
  - scripts/r/relief.R
  - lib/useReliefTexture.ts
routes: []
models: []
test_files:
  - lib/__tests__/reliefAlignment.test.ts
data_flow: reads-existing
last_synced: 2026-08-09
status: complete
phase: all
mdd_version: 11
tags: [alignment, orientation, rayshader, regression-test, cross-language, correctness]
path: Display/Relief
integration_contracts: []
satisfies_contracts: []
security_read_sites: []
known_issues: []
sister_projects: []
---

# 34 — Relief alignment proof

## Purpose

The initiative named this the most likely failure mode of the whole thing: *"a mirrored or
90°-rotated relief is plausible enough to ship by accident."* It was right. **The relief
was upside down**, and every other test in the wave passed while it was.

This feature is the measurement that found it, the fix, and the regression test that stops
it coming back.

## What was wrong

`save_png` wrote the shaded array with north at the **bottom** of the PNG. A north-west
plateau in the heightmap came back in the **south**-west of the render — east-west
correct, north-south mirrored. Painted onto the mesh, that is a relief whose valleys sit
where its ridges belong, and it looks completely plausible.

Nothing else caught it. The R unit tests check dimensions and timings. The cross-language
tests (doc 20) assert that *rayshader's input matrix* is oriented correctly — and it was;
`to_rayshader_orientation` is right, and its own test still passes. The defect was one
step later, on the way **out**, where no test looked.

## The fixture that could fail

A test only proves something if a wrong implementation fails it. Two properties do the
work:

- **Non-square, 96 × 64.** A pure transpose maps a corner marker at (0,0) onto itself, so
  a square fixture cannot detect one. Different dimensions can, and the first assertion is
  simply that the output is still 96 × 64.
- **A marker in exactly one quadrant**, off-centre in both axes: flat ground at 100 m with
  a 900 m block over rows 6–22, columns 10–34 — the north-west. With dimensions pinned,
  that pins every remaining rotation and reflection.

A symmetric fixture passes under all eight dihedral transformations, which is exactly why
one is not used.

The metric is the centroid of pixels whose **luminance deviates** from the image median,
rather than "the brightest pixels" — so the assertion does not depend on which way the
hypsometric palette runs. A third test renders the mirror-image fixture and requires the
centroid to move to the opposite corner, so the first test cannot pass by a metric that
always reports the top-left.

The fixture is built by the same `buildReliefRequest` the UI calls and pushed through the
real `render_cli.R`. Nothing about the path is simulated except the PNG encoder, which is
`pngjs` standing in for the browser canvas (doc 30).

## The fix

`to_image_orientation()` in `scripts/r/heightmap.R`, applied to the shaded array
immediately before `save_png`. It is the mirror of `to_rayshader_orientation()` on the way
in, which makes the service's contract symmetric and checkable:

> Hand the service a heightmap whose row 0 is north, and the PNG it returns has row 0 =
> north.

**Fixed in R rather than in the app.** A `flipY` on the three.js texture would have made
the mesh look right while leaving the service emitting upside-down maps for every other
reader — the CLI's output, any future consumer, and anyone debugging by opening the PNG.
The correction belongs where the convention is documented.

### One wrong turn, worth recording

The first attempt flipped the array's **second** dimension, on the assumption that
rayshader's `[x, y]` convention survived into the shaded output. It did not: by the time
`sphere_shade` has run the array is a plain image array, `[row, col, channel]`. That flip
mirrored the map **east-west** instead — and the fixture caught that too, immediately.
Reasoning about the convention is what produced the bug in the first place; measuring is
what settled it both times.

## Cache invalidation

The output pixels changed, so `RELIEF_RENDER_VERSION` moved `relief-1` → `relief-2`
(`lib/useReliefTexture.ts`). Every entry cached under `relief-1` holds an upside-down
image; without the bump one would be served as a hit, and the fix would appear not to
work — intermittently, which is worse than not at all.

## Business Rules

- **The service returns what it was given, the same way up.** Row 0 in, row 0 out.
- **The output keeps the heightmap's dimensions.** No independent crop, no transpose —
  this is the automatable core of the initiative's extent-agreement argument.
- **Any change to the orientation helpers, to `save_png`'s call, or to the mesh's UV
  mapping must keep this test green.** It is the only thing standing between the codebase
  and a plausible, wrong map.

## Dependencies

- **33-relief-texture-pipeline** — the chain being proved, and `RELIEF_RENDER_VERSION`.
- **30-heightmap-export** — `buildReliefRequest`, so the fixture takes the real path.
- **21-relief-render-script** — `render_relief`, `save_png`, and the orientation helpers.

## Security

None.

## Known Issues

- "Extent agreement" is proved here only as *dimensions preserved*. The stronger visual
  claim — relief and satellite edges coinciding when toggled on the same bbox — was
  confirmed by eye during doc 33's verification but is not automated. It is bounded by the
  fact that neither side computes a crop: the service is handed the app's own array.

## Bugs

(none yet — populated by /mdd bug when issues are reported)
