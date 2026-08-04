---
id: 15-building-lifecycle-and-disposal
title: Building lifecycle — dispose what we build, exactly once
edition: 3dmap2
initiative: performance-optimization
wave: performance-optimization-wave-2
wave_status: complete
depends_on: [14-merged-buildings-mesh]
relates: [13-building-geometry-builder, 14-merged-buildings-mesh]
source_files:
  - lib/useMergedBuildings.ts
  - lib/buildingGeometry.ts
  - components/Buildings.tsx
routes: []
models: []
test_files:
  - lib/__tests__/buildingDisposal.test.tsx
data_flow: reads-existing
last_synced: 2026-08-04
status: complete
phase: all
mdd_version: 11
tags: [threejs, disposal, gpu-memory, lifecycle, buildings, cityscape, react-hooks]
path: Cityscape/Buildings
integration_contracts:
  - from: 14-merged-buildings-mesh
    function: useMergedBuildings
    when: "merged building geometry is superseded or the cityscape unmounts"
    status: done
    verified_at: "lib/useMergedBuildings.ts:79"
satisfies_contracts: []
security_read_sites: []
known_issues:
  - "gl.info.memory.geometries could not be read in the verification browser (no
    accessible renderer handle, and no render loop while the tab is unfocused). Disposal
    is asserted by counting BufferGeometry.dispose() calls in tests instead, which is
    the stronger check; the browser run verified only that nothing renders black."
sister_projects: []
---

# 15 — Building lifecycle and disposal

## Purpose

Nothing in the cityscape was ever disposed. Every rebuild dropped a full city of GPU
buffers on the floor — at Lower Manhattan scale, ~325,000 triangles' worth per rebuild,
and rebuilds happened on *every* re-render. Docs 13 and 14 removed the churn; this
feature makes sure what is still built gets released.

## Three lifetimes

| Object | Lives for | Released |
|--------|-----------|----------|
| per-building `ExtrudeGeometry` | the duration of one merge | in `buildMergedBuildings`, right after `mergeGeometries` |
| merged chunks | until the geometry inputs change | `useMergedBuildings` effect cleanup |
| shared material | the whole cityscape | `Buildings` unmount |

The chunk cleanup is the same shape as Wave 1's heatmap-texture disposal:

```ts
useEffect(() => () => disposeBuildingChunks(chunks), [chunks]);
```

The cleanup closes over the chunks it was created for, so when `chunks` changes React
runs the *old* effect's cleanup — freeing exactly the superseded set, never the live
one. Double disposal under React StrictMode's development double-invoke is harmless
here: `dispose()` releases GPU resources but the geometry keeps its attribute data, so
the next render simply re-uploads.

## Also: the Wave 1 regression is now closed

Wave 1's filter progress reporting updates `filterProgress` roughly 20 times per filter
run. Because `Building` was not memoized, each of those updates re-extruded every
building — about 2 s of pure waste when changing the artifact filter with a city loaded.
Doc 14's memoization removed the cause; the test here pins it, asserting that 20
consecutive unrelated re-renders dispose nothing and build nothing.

## Verification

`lib/__tests__/buildingDisposal.test.tsx` spies on `THREE.BufferGeometry.prototype.dispose`
and counts:

```
✓ lib/__tests__/buildingDisposal.test.tsx (6 tests)
```

- 150 source geometries built → **exactly 150** disposed after merging; the merged
  chunks are handed to the caller, not disposed.
- Same holds with a deliberately small chunk budget that forces many chunks.
- A real geometry change disposes the superseded chunks *and* the new build's
  intermediates.
- **20 unrelated re-renders dispose nothing** — the memo regression check.
- Unmount disposes exactly the chunk count that was rendered.
- Across build → rebuild → rebuild → unmount, every `dispose()` call landed on a
  *distinct* geometry: no double frees.

**Live check** in the production build (Zürich, 2,685 buildings), which is what catches
the dangerous failure — disposing geometry that is still on screen:

1. Cityscape renders with buildings.
2. *Show Buildings* off → buildings gone (unmount → dispose).
3. *Show Buildings* on → buildings return, fully rebuilt.
4. Artifact filter Hampel → Capping → terrain re-filters, **buildings stay rendered
   and unchanged** (they do not depend on the filter).

No console errors at any point.

`npm test` — 78 tests pass. `npx tsc --noEmit` clean; `npm run lint` shows only the
pre-existing `<img>` warning.

## What could not be measured

`gl.info.memory.geometries` was the wave doc's suggested check. It was not obtainable:
the R3F renderer handle is not reachable from the page (it lives in a zustand store
inside the fiber tree, and walking the tree from the canvas did not surface it), and the
headless browser runs no render loop while unfocused. Counting `dispose()` calls in
tests is a stricter check anyway — it catches a leak of one geometry, where a memory
counter would only show a trend — so this is recorded rather than worked around.
