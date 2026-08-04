---
id: performance-optimization
title: 3dmap2 Render Performance Optimization
status: complete
version: 2
last_synced: 2026-08-04
mdd_version: 11
hash: 554aa4e6
created: 2026-08-03
---

# 3dmap2 Render Performance Optimization

## Overview
Make 3dmap2 responsive on modest hardware. After a 3D map is generated, three
interactions are slow today: **switching map style**, **dragging the height
exaggeration slider**, and **zooming/panning** (especially in cityscape mode). This
initiative fixes the code-level causes; it is not about the deploy host.

**Important scoping fact:** the 3D rendering is entirely client-side (`MapCanvas.tsx`
and `CityscapeMap.tsx` are `'use client'`, Three.js runs in the browser). Interaction
performance therefore depends on the *viewing* machine, not the Hetzner server. The
only genuinely server-CPU-bound work is `/api/fetch-mapbox-buildings` (vector-tile
parse + polygon clip), which affects initial cityscape load — that is deliberately
deferred to the backlog (see `TODO.md`).

## Measured Baseline (2026-08-03)

The default artifact filter is Hampel (`filterMethod: 'median'`). Benchmarking its
exact inner loop from `lib/terrainFilters.ts` in Node on an Apple-silicon Mac:

| Terrain size | Hampel filter time |
|--------------|--------------------|
| 512×512 (0.3 MP) | 730 ms |
| 1024×1024 (1.0 MP) | 2,895 ms |
| 2048×2048 (4.2 MP) | **11,362 ms** |

2048×2048 is the realistic stitched size (`maxTiles: 16` → up to 4×4 tiles ×
512 px). The cost is structural: per pixel the filter does ~4 array allocations and
2 full sorts (`get5x5KernelHeights` builds a 25-element array; `calculateMedian`
copies-and-sorts it; `calculateMAD` maps to a new array then sorts again).

This filter currently re-runs on **every** style change and **every** height-slider
change, and runs **twice** on initial load — which is the direct cause of the reported
slowness.

## Root Causes (evidence)

| Cause | Location |
|-------|----------|
| Style change re-runs the whole pipeline: `textureType` is in the tile-loading effect's deps, so switching satellite→streets re-downloads terrain-RGB **and** re-filters, though elevation never changed | `components/MapCanvas.tsx:484` |
| Height slider re-filters: the vertex-displacement effect calls `applyTerrainFilter` and depends on `heightExaggeration` | `components/MapCanvas.tsx:198-333` |
| Filter runs twice on load (once in `loadTiles`, again in the heatmap effect) | `components/MapCanvas.tsx:446-473`, `:487-518` |
| `useRef(new THREE.PlaneGeometry(...))` — the argument is evaluated on every render, allocating and discarding a full geometry (up to ~1 M verts) | `components/MapCanvas.tsx:175`, `components/CityscapeMap.tsx:171` |
| Renderer runs a continuous frameloop with `preserveDrawingBuffer: true`, antialias, and 2048² shadow maps | `components/MapCanvas.tsx:654-671` |
| Large `console.log` objects emitted on every displacement pass | `components/MapCanvas.tsx:247`, `:325` |

Neither component uses `useMemo` anywhere — that is the root enabler of the
recomputation problems.

## Open Product Questions
- [x] Should the faster filter be a new user-selectable option? **No** — the rewrite
      is mathematically identical, so it swaps in place, keeps the existing
      "Hampel (Robust Outlier Filter)" dropdown entry, and remains the default. A
      parity test proves the output is byte-identical (Wave 1, feature 1).
- [x] Should filtering move off the main thread? **Yes** — Web Worker with progress
      reporting, so the UI never freezes regardless of terrain size.
- [x] Buildings rendering (one mesh + `ExtrudeGeometry` + material per building,
      rebuilt every render, never disposed) is the largest remaining win but is
      cityscape-only and a bigger refactor. **Confirmed by the user on 2026-08-03,
      after Wave 1 went live on dev: cityscape mode is still computation-heavy.**
      Promoted from `TODO.md` to Wave 2.

## Waves
| Wave | File | Demo-state | Status |
|------|------|------------|--------|
| Wave 1 | waves/performance-optimization-wave-1.md | Switching map style and dragging the height slider never re-filter terrain (style switch < 100 ms), terrain filtering runs off the main thread with a progress indicator, and the filter itself is ≥10× faster with byte-identical output — all confirmed by before/after measurements. | complete |
| Wave 2 | waves/performance-optimization-wave-2.md | A dense city bbox (Lower Manhattan, ~10,500 buildings) renders in cityscape mode with fewer than 20 draw calls per frame instead of ~21,000, orbits smoothly, and re-renders of the scene (filter change, height slider, progress ticks) rebuild no building geometry at all — with the rendered image unchanged from today. | complete |

Both waves are complete and on `main` (Wave 1 as `0e4563e`, Wave 2 as `a970923`), each
verified live on dev before promotion. **Initiative closed 2026-08-04.**

Remaining performance work — server-side buildings caching, the quality/fidelity knobs
(dpr cap, shadow-map size, `@2x`→`@1x` tiles) and terrain-triangle reduction — stays in
`TODO.md`. It is deliberately not reopened here: those items trade visual output for
speed and need product decisions this initiative never took. The buildings overhaul was
promoted out of `TODO.md` to Wave 2 on 2026-08-04.
