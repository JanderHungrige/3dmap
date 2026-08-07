---
id: 13-building-geometry-builder
title: Building geometry builder — extraction, merging, and a parity guarantee
edition: 3dmap2
initiative: performance-optimization
wave: performance-optimization-wave-2
wave_status: complete
depends_on: []
relates: [14-merged-buildings-mesh, 15-building-lifecycle-and-disposal]
source_files:
  - lib/buildingGeometry.ts
  - scripts/bench-buildings.ts
  - lib/__tests__/fixtures/buildings-manhattan-150.json
routes: []
models: []
test_files:
  - lib/__tests__/buildingGeometry.test.ts
data_flow: reads-existing
last_synced: 2026-08-04
status: complete
phase: all
mdd_version: 11
tags: [threejs, buffergeometry, merge, buildings, cityscape, performance, geojson]
path: Cityscape/Buildings
integration_contracts: []
satisfies_contracts:
  - from: 14-merged-buildings-mesh
    function: buildMergedBuildings
    when: "the cityscape needs building geometry for the current bbox and scale settings"
    status: done
    verified_at: "lib/useMergedBuildings.ts:58"
security_read_sites: []
known_issues:
  - "(resolved by doc 14) This feature only added the module; CityscapeMap kept rendering
    the old per-building meshes until doc 14 wired it in."
  - "(resolved by doc 18) `capTriangulationIsComplete` originally ran only on shapes with
    interior rings. A building that bboxClip shaved into a sliver against the bounding box
    edge has no holes, so the guard never saw it, and it extruded into an open shell —
    8 boundary edges in the exported STL, invisible on screen. The check now runs on every
    polygon and uncappable footprints are dropped (`droppedFootprints`)."
sister_projects: []
---

# 13 — Building geometry builder

## Purpose

The cityscape's cost is not maths, it is draw calls. Every building was a `<mesh>` with
its own `ExtrudeGeometry` *and* its own material, constructed inline in JSX
(`CityscapeMap.tsx:398-430`) — for Lower Manhattan that is 10,540 meshes, 21,080 draw
calls per frame once the shadow pass is counted, to draw 324,708 triangles. About 31
triangles per draw call.

This feature moves that construction into a pure module, `lib/buildingGeometry.ts`, and
merges the result into a handful of chunks. Nothing renders differently yet — doc 14
wires it into the component — but the geometry is now built outside React and, crucially,
is testable.

## What it does

```
features + bbox + plane dims + scale settings + raw terrain ImageData
      │
      ├─ createBuildingGeometries(feature, ctx)   one ExtrudeGeometry per polygon,
      │                                           with the mesh transform baked in
      └─ buildMergedBuildings(features, ctx)      → { chunks, sourceCount, triangleCount }
```

Three details matter:

**The mesh transform is baked into the vertices.** Each building mesh carried
`rotation={[-π/2,0,0]}` and `position={[0, baseElevation, 0]}`. Merged geometry has no
per-building transform left to hold those, so `createBuildingGeometries` applies
`T · R` to the vertices — the same matrix `Object3D` would have composed.

**`uv` is deleted before merging.** `mergeGeometries` requires an identical attribute
set across all inputs and returns `null` rather than throwing on a mismatch. The
building material samples no texture, so the attribute is dead weight and a silent
failure mode. A test asserts it is gone.

**Base elevation still reads *raw* terrain.** Buildings sit on unfiltered ground, as
before — the artifact filter deliberately does not move them.

## Two things that changed on purpose

**A latent `MultiPolygon` bug is fixed.** The old inline code took the centroid from
`feature.geometry.coordinates[0]`. For a `Polygon` that is the outer ring; for a
`MultiPolygon` it is a *ring array*, so destructuring `[lon, lat]` yielded arrays,
the centroid came out `NaN`, and the building's Y position became `NaN` — it silently
vanished. `buildingBaseElevation` now normalises the two shapes first. The captured
Manhattan payload contains zero MultiPolygons (all 10,540 features are `Polygon`), so
this changes nothing measurable there, but `bboxClip` in the buildings route can emit
them, so the bug was reachable. Keeping "the image unchanged" cannot sensibly mean
"keep buildings disappearing".

**The chunk size rationale in the wave doc was wrong.** It said batches should stay
under the 16-bit index limit. That limit does not apply here: `ExtrudeGeometry` output
is *non-indexed*, so a merged chunk has no index buffer to overflow. Chunking is kept
only for frustum-culling granularity, and the budget was raised from 65,536 to 262,144
vertices — which is what takes a dense city from 30 draw calls to 8.

## Verification

Parity is the whole point, so it is asserted at the vertex level, not by counts alone.
`lib/__tests__/fixtures/buildings-manhattan-150.json` holds 150 real buildings captured
from the live dev API; the test builds them through the per-building path, concatenates
the position arrays, and requires the merged chunks to reproduce that stream exactly
(`Object.is` per float).

```
✓ lib/__tests__/buildingGeometry.test.ts (15 tests)
```

Covered: vertex-stream parity, triangle-count parity, chunk count and vertex budget,
bounding spheres present, `MultiPolygon` → several geometries, interior rings producing
more geometry than a solid footprint, empty/degenerate rings skipped without throwing,
`uv` removed, Y-axis mirroring for the rotated mesh, centroid sampling (including the
`MultiPolygon` case that used to be `NaN`), base elevation baked into vertices rather
than a transform, and building height staying decoupled from `heightExaggeration`.

Benchmark (`npm run bench:buildings <payload.json>`), real Lower Manhattan payload,
10,540 buildings:

| approach | draw calls | triangles | build |
|----------|-----------|-----------|-------|
| per-building | **21,080** | 324,708 | 118 ms |
| merged chunks | **8** | 324,708 | 154 ms |

**2,635× fewer draw calls for identical triangles**, at a one-off cost of 154 ms versus
the 118 ms already being spent constructing the same geometry per building. The wave's
"< 20 draw calls" target is met with room to spare.

`npx tsc --noEmit` clean; `npm run lint` shows only the pre-existing `<img>` warning.
`lib/buildingGeometry.ts` is 278 lines, inside the project limit.

## Contract

`satisfies_contracts` records that doc 14 consumes `buildMergedBuildings`. It was
`pending` while this doc only added the capability; doc 14 wired the call site at
`lib/useMergedBuildings.ts:58` and it is now `done`.
