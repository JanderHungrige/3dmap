---
id: 17-printable-solid-builder
title: Printable solid builder — closing the terrain into a watertight model
edition: 3dmap2
initiative: display-and-export
wave: display-and-export-wave-2
wave_status: complete
depends_on: []
relates: [13-building-geometry-builder, 18-printable-export-wiring]
source_files:
  - lib/printableSolid.ts
  - lib/buildingGeometry.ts
  - scripts/print-sample.ts
routes: []
models: []
test_files:
  - lib/__tests__/printableSolid.test.ts
  - lib/__tests__/buildingGeometry.test.ts
data_flow: reads-existing
last_synced: 2026-08-04
status: complete
phase: all
mdd_version: 11
tags: [threejs, geometry, manifold, watertight, 3d-printing, stl, buildings]
path: Export/Printable
integration_contracts:
  - from: 13-building-geometry-builder
    function: buildMergedBuildings
    when: "a cityscape export needs building volumes"
    status: done
    verified_at: "scripts/print-sample.ts:80"
satisfies_contracts:
  - from: 18-printable-export-wiring
    function: buildPrintableSolid
    when: "the user exports STL or OBJ"
    status: done
    verified_at: "lib/sceneExport.ts:116"
security_read_sites: []
known_issues:
  - "Buildings clipped at the bbox edge can extend past the terrain's skirt and float
    outside the ground solid. Not seen in the fixture, but bboxClip can produce it."
  - "LATENT APP BUG (pre-existing, not introduced here): in the `useRealScale: false`
    branch, terrain displacement uses a computed baseScale (elevation range normalised to
    25% of plane width, offset by minElevation) while building base elevation uses a fixed
    0.01 factor with no min offset. On a 975 m-relief terrain that is a ~4x scale
    disagreement and buildings float far above the ground. Invisible today because
    app/page.tsx:24 hardcodes useRealScale = true, where both paths share the horizontal
    scale factor and agree. Anything that re-enables the normalized-scale control must fix
    this first."
  - "The whole-model check cannot distinguish a genuinely broken mesh from two closed
    volumes that touch. Strict manifoldness is therefore asserted per volume — the ground
    solid, and each building — rather than on the union."
sister_projects: []
---

# 17 — Printable solid builder

## Purpose

The terrain on screen is a displaced `PlaneGeometry`: an open sheet with a boundary. A
slicer given that has nothing to fill, which is why the app's existing STL export has
never been printable. `lib/printableSolid.ts` closes it.

```
terrain surface  (exactly as rendered)
+ skirt walls    (boundary loop dropped to a base plane)
+ base cap       (fan from a centre vertex)
+ buildings      (already-closed prisms, appended)
→ scaled to millimetres
```

## Three things the build got wrong first

Recording these because each was invisible to the check that was supposed to catch it.

**1. Watertight but inside-out.** The first version scored 0 boundary edges and 0
non-manifold edges — and every face pointed inward. Edge counting cannot see winding.
The fix was to add **signed volume** (divergence theorem) to the report: a correctly
oriented closed mesh has positive volume. It is now a success criterion.

**2. Hand-derived boundary order was wrong.** I first walked the boundary from grid
coordinates — top edge left→right, right edge down, and so on. That produced 22 duplicate
directed edges: the skirt disagreed with the terrain about which side was outside.

The fix is to take the boundary from the mesh's **own topology**: a boundary edge is a
directed edge `a → b` whose reverse does not exist, so the wall closing it must traverse
`b → a`. This is not just more robust — it removes any dependence on the grid, so Wave 4's
resampled surface will work through the same code unchanged.

**3. Two of 150 real buildings were not closed at all.** The initiative doc asserted
building prisms are already closed volumes. Mostly true — but `ExtrudeGeometry` silently
drops cap ears it cannot resolve, so a degenerate interior ring produces a prism with
**an open roof and floor** while the walls build fine. Invisible on screen; fatal for
printing.

Diagnosing it took three wrong guesses (duplicate closing point, sliver area, ring
winding) before measuring the actual cap triangulation. The discriminator turned out to be
simply *having a hole at all*: those two features are the only ones in the fixture with
interior rings, and both holes are degenerate.

The fix is in `lib/buildingGeometry.ts`: when a shape has holes, check whether earcut
produced the expected face count (`contour + holeVertices + 2·holes − 2`), and if not,
rebuild from the outer ring alone. **Keep the building's mass, lose a courtyard that was
already unusable** — the alternative is a prism with no roof. The count is reported as
`droppedHoles` and warned about. `buildingGeometry.test.ts` now asserts that *no* building
in the fixture is open.

This slightly changes the rendered image — those two buildings gain roofs — which is a
fix, not a regression; a single-sided material made them see-through before.

## What "watertight" means for a multi-volume model

The printable model is a **set** of closed volumes, not one mesh. Adjacent buildings
genuinely abut, so their shared faces show up as non-manifold on the welded union even
though every individual volume is perfectly closed and every slicer unions overlapping
solids without complaint.

So the checks are applied at the level where they mean something:

| Check | Union (whole model) | Per volume |
|-------|--------------------|------------|
| boundary edges = 0 | **required** — an open surface anywhere still shows | required |
| signed volume > 0 | **required** | required |
| non-manifold edges = 0 | not meaningful (coincident faces by design) | **required** |
| inconsistent winding = 0 | not meaningful | **required** |

Wave 2's success criteria were refined to match, with the reason recorded in the wave
doc. Getting non-manifold to zero on the union would need boolean CSG, which the
initiative explicitly ruled out.

`lib/__tests__/printableSolid.test.ts` includes a test asserting the union *does* have
non-manifold edges — so the distinction stays deliberate instead of being "fixed" later
by someone reacting to a scary number.

## Verification

`npm run print:sample` — the wave's demo-state. It builds terrain through the real
pipeline (synthetic Terrain-RGB → the app's own Hampel filter → vertex displacement),
optionally adds the 150-building fixture, writes a binary STL, and exits non-zero if the
result is not printable.

```
terrain grid   : 128x128
buildings      : yes (3944 triangles)
triangles      : 38248
size           : 150.0 x 65.2 x 25.1 mm (base 3 mm)

whole model (ground + every building — a set of closed volumes):
  boundary edges   : 0   PASS
  signed volume    : 105174.6 mm^3   PASS
  coincident faces : 3 edges shared by touching buildings (expected)

ground solid on its own (must be strictly manifold):
  boundary edges     : 0   PASS
  non-manifold edges : 0   PASS
  inconsistent edges : 0   PASS
```

Terrain-only runs identically clean at 0/0/0. Buildings stand **7.23 mm above the
highest terrain point** — the check that the sample is actually demonstrating something.

### The sample script was wrong before that (2026-08-04)

The first version produced a file where **the buildings were invisible**, which the user
caught by opening it. Two defects, both in the demo script rather than the builder:

1. It passed `terrainImageData: null`, so every building's base elevation was 0 while the
   terrain rose to 2.5 world units — the buildings were buried inside the hillside.
2. It passed `useRealScale: false`. That is the branch the app never uses (see
   `known_issues`), and the one where terrain and building vertical scales disagree.

It also framed the model on the full Manhattan bbox while the fixture is only the *first*
150 of 10,540 buildings, covering 35% × 16% of it — so even unburied they would have been
a small cluster on mostly-empty ground. And the synthetic terrain had 975 m of relief,
which at real scale dwarfs 50 m buildings.

The script now mirrors the app exactly: real scale, terrain passed through so base
elevations follow the ground, city-appropriate relief (~90 m), and the frame cropped to
the fixture's own extent. **Lesson for Wave 3:** the export must take geometry from the
scene, which already has the app's scale baked in — recomputing it independently is how
this went wrong.

`lib/__tests__/printableSolid.test.ts` — 20 tests: closed and outward-facing at 2×2,
3×5, 8×8, 16×12 and 64×64; flat terrain; the 1×1 degenerate grid; that a bare displaced
grid really does have 32 boundary edges before closing (the baseline the wave records);
exactly one boundary loop of the expected length; a two-sheet surface is refused with a
clear message; width scales to 50/150/220 mm within 0.01; aspect ratio preserved; base
thickness of 1/3/10 mm lands exactly; terrain vertices and index block reproduced
verbatim under the known transform; buildings appended triangle-for-triangle; empty
building list is a no-op.

`npm test` — **99 tests pass**. `npx tsc --noEmit` clean; `npm run lint` shows only the
pre-existing `<img>` warning.

## Wired in Wave 3

Doc 18 connects this to the Save button (`lib/sceneExport.ts:116`), so
`satisfies_contracts` is now `done`. Wiring it up immediately found a hole this module
could not have caught on its own: a building `bboxClip` had shaved into a sliver
extruded into an open shell, putting 8 boundary edges into an otherwise watertight
model. See doc 18 for the diagnosis and the fix in `lib/buildingGeometry.ts`.

Still outstanding, and still only you can do it: putting the written STL through a real
slicer.
