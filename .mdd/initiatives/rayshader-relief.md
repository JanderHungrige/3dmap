---
id: rayshader-relief
title: Rayshader relief — server-side rendering, painted on the live terrain
status: active
version: 1
hash: 82ac25e3
created: 2026-08-07
---

# Rayshader relief

## Overview

Make the rayshader render work on the Hetzner host, and turn its output into something
you can actually move around in: the shaded relief becomes a **texture on the existing
three.js terrain mesh**, so zooming, panning and orbiting are the OrbitControls the app
already has — smooth by construction, with no new viewer to build.

Generation may take minutes. Navigation must never wait for it.

## Where this actually stands (measured 2026-08-07)

The feature looks implemented and cannot run in production. Two independent blockers:

| Blocker | Location | Consequence |
|---------|----------|-------------|
| The R binary path is a hardcoded macOS conda path | `app/api/rayshader-render/route.ts:33` (plus `R_LIBS_USER`, `R_LIBS`, `PATH` at `:47-53`) | `spawn` fails immediately inside the container — the path does not exist on Linux |
| The runtime image is `node:20-slim` | `Dockerfile:17` | No R, no rayshader, no GDAL/PROJ/GEOS for `terra` |

Two things are better than expected, and they shape the whole plan:

- **`scripts/render_map.R` is 2D-only.** `sphere_shade` → `height_shade` overlay →
  `ray_shade` shadow → `ambient_shade` shadow → `save_png`. There is no `plot_3d`, no rgl
  3D window, and the route already sets `RGL_USE_NULL=TRUE`. **No GPU is required at
  all** — which is exactly why this is viable on a small box. The cost is pure CPU and
  RAM.
- **It already crops to the bbox in EPSG:3857**, the same projection the app's terrain
  texture uses. The extent needed to line up with the mesh's UVs is already being
  computed.

The gap against the requirement is the display, not the render: the result is shown as a
plain `<img>` (`app/page.tsx:578`). There is no zoom or pan today, smooth or otherwise.

### Where the time goes

The last local run (`rayshader_log.txt`) built a **1511 × 1623** matrix from 20 tiles at
zoom 13. Cost is concentrated in two calls, and both scale badly:

- `ray_shade(maxsearch = 300)` — roughly O(n² · maxsearch)
- `ambient_shade()` — the most expensive call in the script by a wide margin

That is the lever the quality ladder pulls on.

## Product Decisions (settled with the user, 2026-08-07)

- [x] **What gets the smooth zoom/pan?** The relief becomes a **terrain texture** on the
      existing 3D mesh — a new entry in the Texture dropdown, exactly the integration
      shape doc 16 (`no-texture-mode`) already established. Navigation is the existing
      OrbitControls. No second viewer.
- [x] **Where does R run?** A **separate sidecar container** on the same host, reachable
      only on the internal docker network. Keeps the Next.js image small and its builds
      fast, isolates a heavy C++ dependency tree, and lets the renderer be memory-capped
      and restarted independently. This is "Option 3" from the project's own
      `RAYSHADER_SETUP.md`.
- [x] **How long may it take?** Minutes are acceptable — so the transport is an
      **asynchronous job with polling**, not a blocking request. A blocking POST would be
      killed by Nginx Proxy Manager and by `fetch` long before the render finished.
- [x] **The user chooses the cost.** A **render quality** control with five levels —
      `low`, `mid`, `high`, `very high`, `crazy` — defaulting to **high**.

## Open Product Questions

- [ ] Should the relief **replace** the satellite texture, or be **blended** with it?
      Rayshader's `add_overlay` can composite satellite imagery over the hillshade, which
      is the look most rayshader maps are known for. Replacing is simpler; blending is
      prettier and costs one more parameter. (Affects Wave 3's control surface.)
- [ ] Should the relief be shaded from the **same filtered heightmap the mesh uses**
      (Hampel/capping, doc 09/11), or from raw Terrain-RGB as `render_map.R` does today?
      Shading and geometry disagreeing is a real artefact risk; matching them costs
      passing the heightmap to the service instead of letting it fetch its own tiles.
- [ ] Does the existing **2D poster view** survive? Once the relief is a texture, the
      `<img>` render mode is redundant — keep it as a separate export, or retire it?
- [ ] **Cache budget.** Renders are cached by bbox+quality on a volume. What disk
      allowance, and what eviction — LRU, age, or manual?

## Waves

| Wave | File | Demo-state | Status |
|------|------|------------|--------|
| Wave 1 | waves/rayshader-relief-wave-1.md | The renderer runs headless in its own container on the Hetzner host and writes a relief PNG from a real bbox, with time and peak RAM measured for every quality level — so the ladder's numbers are calibrated, not guessed. | planned |
| Wave 2 | waves/rayshader-relief-wave-2.md | The app can ask for a render and get one back: POST returns a job id, polling reports progress, the PNG arrives, one render runs at a time, and an identical request is served instantly from cache. | planned |
| Wave 3 | waves/rayshader-relief-wave-3.md | Choosing "Rayshader Relief" and a quality level renders the shaded terrain, paints it on the mesh in the correct orientation and extent, and the scene orbits, zooms and pans smoothly throughout. | planned |
| Wave 4 | waves/rayshader-relief-wave-4.md | Both containers deploy to dev and prod unattended through the existing CI and cron, with memory and CPU limits proven to keep a "crazy" render from disturbing the other stacks on the box. | planned |

Wave 1 is the foundation and deliberately front-loads **measurement** — the box is shared
with BattleFuel, Förderung and `3dmap-server`, its free headroom is not currently known,
and every resolution cap in the ladder should come from a number rather than a guess.
Waves 2 and 3 are the service and the UI. Wave 4 is the deploy, last because the earlier
waves can be exercised on the host by hand.

## Constraints that shape every wave

- **No GPU, and none needed.** Nothing in the plan may reintroduce `plot_3d`/rgl.
  `RGL_USE_NULL=TRUE` stays.
- **The box is shared.** A render must not be able to starve or OOM the neighbours.
  Container `mem_limit` and `cpus` are requirements, not tuning.
- **Concurrency 1.** One render at a time, queued. A small box cannot do better and
  should not try.
- **Alignment is a correctness property, not a detail.** `render_map.R` transposes and
  flips the matrix for rayshader's convention (`t(elmat)`, then column reversal). The
  saved PNG must map onto the mesh's UV space exactly — a mirrored or 90°-rotated relief
  is the most likely failure mode of this entire initiative, and it looks plausible
  enough to ship by accident. Wave 3 asserts it explicitly.
- **`frameloop="demand"` (doc 12).** Applying the texture is not a repaint on its own;
  it needs `invalidate()`, the same as every other texture swap.

## Notes

`RAYSHADER_SETUP.md` predates the working script — it still describes the route as "a
placeholder that generates fake SVG images", which is no longer true. It should be
rewritten or retired as part of this initiative.

A sister project, `3dmap-server` (FastAPI, on hold, `/Users/jwh/Code/3DMap`), was
considered as a home for the render service and rejected for now: reviving a paused
service to host an R process adds a second thing to maintain without making the R process
any easier to run.
