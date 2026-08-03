---
id: 11-terrain-filter-worker
title: Terrain filtering in a Web Worker with real progress
edition: 3dmap2
initiative: performance-optimization
wave: performance-optimization-wave-1
wave_status: complete
depends_on: [09-fast-hampel-filter, 10-memoized-terrain-pipeline]
relates: [09-fast-hampel-filter, 10-memoized-terrain-pipeline]
source_files:
  - lib/terrainFilter.worker.ts
  - lib/terrainFilterProtocol.ts
  - lib/useFilteredTerrain.ts
  - lib/useTerrainData.ts
  - lib/terrainFilters.ts
  - components/TerrainFilterStatus.tsx
  - components/MapCanvas.tsx
  - components/CityscapeMap.tsx
routes: []
models: []
test_files:
  - lib/__tests__/terrainFilterProgress.test.ts
data_flow: reads-existing
last_synced: 2026-08-03
status: complete
phase: all
mdd_version: 11
tags: [web-worker, transferable, progress, cancellation, terrain, performance]
path: Terrain/Filtering
integration_contracts:
  - from: 10-memoized-terrain-pipeline
    function: useTerrainData
    when: "the filtered heightmap is produced"
    status: done
    verified_at: "lib/useTerrainData.ts:172"
satisfies_contracts: []
security_read_sites: []
known_issues:
  - "Heatmap texture generation and vertex displacement are still main-thread work
    (~350 ms combined at the test terrain size). They are unrelated to the filter and
    are not in this wave's scope."
  - "The pixel buffer is copied once (~5 MB at the test size) before being transferred,
    because the component keeps its ImageData for the heatmap and building base
    elevations. Transferring the original would detach it."
sister_projects: []
---

# 11 — Terrain filter worker

## Purpose

Doc 09 made the filter 11× faster and doc 10 stopped it running when it did not need
to. What remained was that when it *does* run, it ran on the main thread — so the
whole UI froze for the duration, with an indefinite spinner and no way to tell a slow
filter from a hung one. This feature moves it into a Web Worker.

## Design

```
useFilteredTerrain (main)                    terrainFilter.worker.ts
  ├─ id = ++requestId
  ├─ pixels = imageData.data.slice()
  ├─ postMessage({id, buffer, w, h, method}, [buffer])  ──►  applyTerrainFilter(..., onProgress)
  │                                                     ◄──  {type:'progress', rowsDone, rowsTotal}
  │                                                     ◄──  {type:'result', heights}  [transferred]
  └─ drop anything whose id !== requestId
```

The message contract lives in its own DOM-free module (`terrainFilterProtocol.ts`) so
both sides share the same types without either importing the other's environment.

**Progress** is real, not simulated. `applyTerrainFilter` gained an optional
`onProgress(rowsDone, rowsTotal)` callback that the Hampel loop fires every 64 rows;
the single-pass filters report once at completion. The worker forwards each report
and `TerrainFilterStatus` renders a percentage and bar.

**Cancellation is `worker.terminate()`, not a cancel message.** The filter is a tight
synchronous pixel loop — a `{type:'cancel'}` message would sit unread in the worker's
queue until the run it was meant to cancel had already finished. Terminating is the
only thing that actually stops the work. One worker therefore serves one request:
the effect cleanup terminates it, so changing `bbox` or `filterMethod` mid-run kills
the old run immediately. Worker startup is a few milliseconds against a filter
measured in hundreds.

**Supersession** is belt-and-braces on top of that: a monotonic `requestId` travels
with the request and comes back on every reply, and anything that is not the newest
id is dropped. A stale result can never overwrite a newer one even if a message is
already in flight when termination happens.

**Transfer, not clone.** The result `Float32Array` is transferred back with zero
copies. The request pixels are *copied* first (`imageData.data.slice()`) and then
transferred — deliberately, because transferring the original `ImageData` buffer
would detach it on the main thread, and both the heatmap texture and the Cityscape
building base elevations still read it.

**Failure modes are all handled:**
- `Worker` undefined (SSR, restricted embeds) → synchronous filtering, same result.
- `new Worker(...)` throws → warn and fall back to synchronous.
- Worker throws internally → `{type:'error'}` with the message.
- Worker crashes → `onerror`.

Every one of those paths calls the same `fail()`, which logs with context
(dimensions and method), clears the loading counter, and sets `filterError` — so the
UI can never be left stuck in a loading state, which was an explicit wave requirement.

## File split

Adding this to `useTerrainData.ts` pushed it to 355 lines, past the project's 300-line
limit, so filtering moved into `lib/useFilteredTerrain.ts` (181 lines) and
`useTerrainData.ts` (215 lines) kept tile loading and textures. That is also a cleaner
seam: filtering is now independently testable and independently replaceable.

## Verification

Measured in the **production build**, Chrome, bbox `7.70, 45.97, 7.82, 46.04` →
3×3 terrain-RGB tiles at z13, ≈1.3 Mpx stitched terrain (Hampel ≈ 300 ms of CPU work
at this size, extrapolating from doc 09's benchmark).

Direct A/B: switch the filter method to **capping** (a trivial single linear pass)
versus **Hampel** (the expensive one) and sum all `longtask` durations for each. If
Hampel were still on the main thread it would add its full cost; if it is in the
worker the two must be indistinguishable.

| Round | capping — main-thread blocking | Hampel — main-thread blocking |
|-------|-------------------------------|-------------------------------|
| 1 | 372 ms | 353 ms |
| 2 | 348 ms | 405 ms |
| 3 | 318 ms | 349 ms |

Indistinguishable — the Hampel work costs **zero** main-thread time. The ~350 ms both
columns share is heatmap texture regeneration plus vertex displacement, neither of
which this feature touches (recorded in `known_issues`).

Progress overlay confirmed live in both rendering modes: "Filtering terrain… 60%" in
3D-map mode and "… 87%" in Cityscape mode, both captured mid-run with the previous
terrain still rendered and the UI responsive. Six rapid back-to-back filter-method
changes (the supersession path) produced no stale results and no console errors.

Worker chunk emission confirmed in the build output: `.next/static/chunks/677.*.js`
contains the worker and is self-contained.

`npm test` — 46 tests pass (39 parity + 7 new progress-contract tests asserting
monotonic row counts, a guaranteed final 100% report, intermediate steps on the
Hampel path, and byte-identical output with and without a progress callback).
`npx tsc --noEmit` clean; `npm run lint` shows only the pre-existing `<img>` warning.

## Note on the measurement method

A `requestAnimationFrame`/`setTimeout` heartbeat was tried first as a freeze detector
and discarded: the headless browser throttles both when the tab is not foregrounded
(rAF fired zero times; timer gaps hit 1002 ms with no matching long task). The
`longtask` PerformanceObserver is not subject to that throttling, which is why the
A/B above uses it.
