---
id: performance-optimization-wave-2
title: "Wave 2: Cityscape buildings overhaul"
initiative: performance-optimization
initiative_version: 2
status: in_progress
depends_on: performance-optimization-wave-1
demo_state: "A dense city bbox (Lower Manhattan, ~10,500 buildings) renders in cityscape mode with fewer than 20 draw calls per frame instead of ~21,000, orbits smoothly, and re-renders of the scene (filter change, height slider, progress ticks) rebuild no building geometry at all — with the rendered image unchanged from today."
created: 2026-08-04
hash: 90de6961
---

# Wave 2: Cityscape buildings overhaul

## Demo-State
A dense city bbox (Lower Manhattan, ~10,500 buildings) renders in cityscape mode with
fewer than 20 draw calls per frame instead of ~21,000, orbits smoothly, and re-renders
of the scene (filter change, height slider, progress ticks) rebuild no building
geometry at all — with the rendered image unchanged from today.
*(This wave is not complete until this can be manually demonstrated.)*

## Measured Baseline (2026-08-04)

Real payloads from the live dev API (`POST /api/fetch-mapbox-buildings`):

| bbox | buildings | JSON | triangles | draw calls / frame |
|------|-----------|------|-----------|--------------------|
| Zürich centre `8.53,47.36,8.55,47.38` | 2,685 | 1.7 MB | — | ~5,370 |
| Lower Manhattan `-74.012,40.700,-73.980,40.730` | **10,540** | 6.3 MB | 324,708 | **21,080** |

Draw calls = one per building mesh, doubled because every building has
`castShadow` and so is drawn again in the shadow pass. 324,708 triangles across
21,080 draw calls is **~31 triangles per call** — the GPU spends its frame on state
changes, not geometry.

Building the same geometry and merging it into a single `BufferGeometry` was measured
at **110 ms once**, versus **97 ms** already spent constructing them separately —
i.e. merging is essentially free and yields the identical 324,708 triangles in
**2 draw calls**.

The server side is explicitly *not* the bottleneck: the API answered in 0.68 s
(Zürich) and 0.94 s (Manhattan). Caching it is TODO item 2 and stays out of this wave.

## Success Criteria (measured, not impressions)

| Metric | Baseline (2026-08-04) | Target |
|--------|-----------------------|--------|
| Draw calls per frame, Manhattan bbox | 21,080 | **< 20** |
| Triangles rendered | 324,708 | **324,708** (unchanged) |
| Rendered image | — | **visually identical** to today (screenshot comparison at a fixed camera) |
| Building geometry rebuilds per unrelated re-render (filter change, slider, progress tick) | full rebuild, ~97 ms each | **0** |
| Building `THREE.Material` instances | ~10,540 | **1** |
| Geometry disposal on rebuild/unmount | none (leaks) | **all disposed**, asserted by test |

Baseline draw-call and triangle numbers come from constructing the real Manhattan
payload through the current `polygonToShape` + `ExtrudeGeometry` path. Re-measure the
same way, and read `gl.info.render.calls` in the browser for the live figure.

## Features
| # | Feature | Doc | Status | Depends on |
|---|---------|-----|--------|------------|
| 1 | building-geometry-builder | .mdd/docs/13-building-geometry-builder.md | complete | — |
| 2 | merged-buildings-mesh | .mdd/docs/14-merged-buildings-mesh.md | complete | building-geometry-builder |
| 3 | building-lifecycle-and-disposal | .mdd/docs/15-building-lifecycle-and-disposal.md | complete | merged-buildings-mesh |

### 1. building-geometry-builder
Extract the per-building geometry construction out of the `Building` React component
into a pure module (`lib/buildingGeometry.ts`): GeoJSON features + bbox + plane
dimensions + scale settings in, one merged `THREE.BufferGeometry` out.

This is the seam that makes the rest testable. Today the logic is entangled with
render: `polygonToShape`, the centroid/base-elevation sampling and
`new THREE.ExtrudeGeometry(...)` all run inline in JSX
(`components/CityscapeMap.tsx:398-430`), so none of it can be exercised without a
renderer.

Requirements:
- Same shape maths as today, including the deliberate Z inversion for the rotated
  coordinate system and the `MultiPolygon` handling.
- Base elevation still sampled from the **raw** terrain `ImageData` at the building
  centroid, exactly as now (this is not the filtered heightmap — keep it that way so
  the wave changes nothing visually).
- Delete the `uv` attribute before merging (the standard material does not use one
  here) so `mergeGeometries` gets a consistent attribute set; a mismatch makes it
  return `null` silently.
- Tests: vertex/triangle count parity against the per-building path over a real
  captured payload fixture, and correct handling of `MultiPolygon`, interior rings
  (holes) and a degenerate/empty ring.

### 2. merged-buildings-mesh
Replace the ~10,540 `<mesh>` elements with a small, fixed number of merged meshes
sharing **one** `meshStandardMaterial` (`color 0xcccccc, roughness 0.7, metalness 0.1`
— unchanged).

Chunking rather than a single mesh: merge in batches (target ~64k vertices per batch)
so that a batch stays under the 16-bit index limit where possible and so a future
frustum-culling or LOD pass has something to work with. A handful of meshes still
satisfies "< 20 draw calls".

`InstancedMesh` is deliberately **not** the approach: building footprints are all
different polygons, so there is no single instance geometry to repeat. Merging is the
correct primitive here.

Memoize on exactly the inputs that change the geometry — `buildings`, `bbox`,
`planeWidth/Height`, `useRealScale`, `heightExaggeration`, and the terrain data used
for base elevation — and nothing else. This is what makes an unrelated re-render (a
filter-progress tick, a texture swap) cost zero.

Note `frameloop="demand"` from Wave 1: swapping the merged geometry must `invalidate()`
like the terrain paths do, or the new buildings will not appear until something else
triggers a frame.

### 3. building-lifecycle-and-disposal
Every geometry this wave creates must be disposed exactly once: when the merged result
is superseded, and on unmount. Today nothing is disposed at all — each rebuild leaks a
full city of GPU buffers.

Also fixes a regression introduced by Wave 1: `filterProgress` updates roughly 20 times
per filter run, and because `Building` is not memoized, each update currently
re-extrudes every building (~97 ms × 20 ≈ 2 s of pure waste when changing the artifact
filter with a city loaded). Feature 2's memoization removes the cause; this feature
adds the test that pins it.

Requirements:
- Intermediate per-building geometries are disposed immediately after merging — they
  exist only as merge inputs.
- A test asserting dispose counts: N built → N disposed after merge, and the merged
  geometry disposed on replacement/unmount.
- Verify with `gl.info.memory.geometries` in the browser that the count is stable
  across repeated filter/style/slider changes rather than climbing.

## Open Research
- Confirm the real `gl.info.render.calls` figure in the browser before and after.
  The 21,080 baseline is derived from the payload (one mesh per building, doubled for
  the shadow pass) and should be corroborated against the renderer's own counter on a
  loaded Manhattan scene.
- Decide whether buildings should keep `castShadow`. It doubles the draw calls and, at
  the merged-mesh scale, may cost more than it adds visually — but disabling it changes
  the rendered image, which this wave otherwise promises not to do. If it looks
  worthwhile, it belongs in the "quality knobs" TODO item, not here.
- Check whether the 6.3 MB Manhattan JSON parse is itself a visible stall on the main
  thread. If so, note it for the server-caching item rather than expanding this wave.
