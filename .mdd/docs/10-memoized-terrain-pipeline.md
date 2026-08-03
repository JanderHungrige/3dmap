---
id: 10-memoized-terrain-pipeline
title: Memoized terrain pipeline — one shared hook, no redundant recompute
edition: 3dmap2
initiative: performance-optimization
wave: performance-optimization-wave-1
wave_status: complete
depends_on: [09-fast-hampel-filter]
relates: [09-fast-hampel-filter, 11-terrain-filter-worker, 12-renderer-runtime-tuning]
source_files:
  - lib/useTerrainData.ts
  - lib/heatmapTexture.ts
  - components/MapCanvas.tsx
  - components/CityscapeMap.tsx
routes: []
models: []
test_files:
  - lib/__tests__/useFilteredTerrain.test.tsx
data_flow: reads-existing
last_synced: 2026-08-03
status: complete
phase: all
mdd_version: 11
tags: [react-hooks, memoization, useEffect, terrain, mapbox-tiles, performance, refactor]
path: Terrain/Pipeline
integration_contracts: []
satisfies_contracts: []
security_read_sites: []
known_issues:
  - "The original browser measurement of the height-slider claim was invalid (Leva's
    number input was never actually committed). Corrected in this doc and replaced with
    a rendering test; see the Correction section."
  - "CityscapeMap.tsx is still 722 lines (was 864), over the 300-line project limit.
    The remaining bulk is building extrusion and deck.gl camera sync, untouched by this
    feature."
  - "The filter still runs on the main thread — 179 ms measured at this test size.
    Doc 11 (terrain-filter-worker) moves it off-thread."
sister_projects: []
---

# 10 — Memoized terrain pipeline

## Purpose

The filter got 11× faster in doc 09, but the app was still running it when nothing
that feeds it had changed. Switching map style re-downloaded the terrain-RGB tiles
and re-filtered; every initial load filtered twice. This feature makes each piece of
work depend only on its actual inputs.

## The dependency mistake

Both canvases had one effect keyed on `[bbox, onLoadingChange, filterMethod, textureType]`
that did *everything*: fetch the visual texture, fetch terrain-RGB, filter, compute
elevation bounds, build the heatmap. Because `textureType` was in that list, changing
the map style re-ran all of it — including a fresh network download of terrain data
that had not changed and a full filter pass over it.

A second effect (`MapCanvas.tsx:487–518`) then filtered *again* on load, so every
initial render paid the filter cost twice. That second copy also pulled the module in
with a synchronous CommonJS `require('@/lib/terrainFilters')` inside a client
component, next to a static ESM import of the same module at the top of the file.

`TerrainMesh`'s displacement effect called `applyTerrainFilter` a third time, and was
keyed on `heightExaggeration` — so dragging the height slider re-filtered the whole
image on every single change event.

## What the work actually depends on

```
terrain-RGB download   <- bbox
visual texture         <- bbox + textureType
filtered heightmap     <- terrain ImageData + filterMethod
elevation min/max      <- filtered heightmap
heatmap texture        <- terrain ImageData + elevation bounds
vertex displacement    <- filtered heightmap + heightExaggeration + useRealScale + meshResolution
```

`lib/useTerrainData.ts` implements exactly that graph. Crucially the filtered
heightmap does **not** depend on `heightExaggeration`, `useRealScale` or
`textureType`, so a slider drag reaches only the last line.

The heightmap and everything derived from it are returned as one `FilteredTerrain`
object (`heights`, `width`, `height`, `minElevation`, `maxElevation`). Bundling them
is deliberate: previously the mesh computed its own min/max while the legend read a
separately-stored copy from component state, so the two could disagree mid-transition.
One object cannot drift from itself.

## Open Research resolved: shared hook, not duplication

The wave doc asked whether `CityscapeMap.tsx` could share this code with
`MapCanvas.tsx` rather than duplicating the fix. **It can, and it now does.** The two
files carried this logic verbatim — `CityscapeMap.tsx` even labels its copies "EXACT
COPY from MapCanvas". Both now call `useTerrainData` and both `TerrainMesh` variants
take a `filteredTerrain` prop. `generateHeatmapTexture` (previously duplicated in
full) moved to `lib/heatmapTexture.ts`, together with the colour ramp, which the
MapCanvas legend had also reimplemented inline as a third copy.

Net effect: `MapCanvas.tsx` 712 → 467 lines, `CityscapeMap.tsx` 864 → 722.

## Behaviour deliberately preserved

- Terrain dimensions are now taken from the terrain-RGB `ImageData` rather than the
  satellite canvas. These are always equal — `stitchTiles` uses the same 512 px tile
  grid and the same crop maths for every style — so this removes a fallback branch
  (`if (textureType === 'heatmap' || !textureWidth)`) without changing any value.
- The heatmap texture still colours **raw** decoded elevation and takes only its
  legend bounds from the filtered data, exactly as before.

Two incidental fixes came with the refactor: superseded `THREE.Texture` objects are
now disposed instead of leaked on every style switch, and the two per-pass
`console.log`s in `MapCanvas` (which serialised large objects on every displacement)
are gone — they referenced props the refactor removed, so leaving them was not an
option. That was listed under doc 12; it is done here.

## Verification

Measured in the **production build** (`npm run build && npx next start -p 3010`),
Chrome, alpine bbox `7.70, 45.97, 7.82, 46.04`, Hampel filter, Medium mesh.
Instrumentation: a `PerformanceObserver` on `longtask` (main-thread blocks ≥ 50 ms)
plus a `resource` observer counting `terrain-rgb` tile requests.

| Action | terrain-RGB requests | long tasks (main-thread blocks) |
|--------|----------------------|---------------------------------|
| Switch style Satellite → Streets | **0** | **none** |
| Change filter method (control) | 0 | 179 ms, 162 ms |

The second row is the control: changing something the heightmap *does* depend on still
does the work, which proves the memo is live rather than silently dead. Before this
change, the first row would have re-downloaded terrain and re-run the filter.

### Correction — the height-slider claim

This doc originally also reported "10 successive height-exaggeration changes → 0 filter
runs" from the same browser session. **That measurement was invalid and has been
removed.** The Leva number input was being driven by injecting a value with the native
setter, which updates the input's DOM text but does not commit to Leva's store — the
slider fill stayed at zero width throughout, and later attempts used values outside
Leva's `min: 1, max: 5` range, which Leva rejects outright. The height exaggeration
never actually changed, so counting zero filter runs proved nothing.

The claim itself is correct, and is now asserted where it cannot rot —
`lib/__tests__/useFilteredTerrain.test.tsx` renders the hook and re-renders it nine
times with a changing display prop, asserting the filter ran exactly **once**, plus
that it *does* re-run when `filterMethod` or the terrain data changes. jsdom has no
`Worker`, so the hook takes its synchronous path and every filter run is a countable
call. Added while building doc 12, which is where the bad measurement surfaced.

Both rendering modes were exercised: the 3D map (style switch confirmed visually — new
texture, identical silhouette) and Cityscape (`POST /api/fetch-mapbox-buildings` → 200,
terrain renders identically). No console errors in either.

`npx tsc --noEmit` clean. `npm run lint` — the three `react-hooks/exhaustive-deps`
warnings that previously covered these effects are gone; only the pre-existing
`<img>` warning in `app/page.tsx` remains. `npm test` (39 parity tests) still passes.

## The seam for doc 11

`useTerrainData`'s filter effect is now the single place the filter is invoked from
the whole app. Doc 11 replaces the body of that one effect with a worker round-trip;
nothing else in either component has to change.
