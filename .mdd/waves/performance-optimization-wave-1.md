---
id: performance-optimization-wave-1
title: "Wave 1: Terrain pipeline & filter performance"
initiative: performance-optimization
initiative_version: 1
status: in_progress
depends_on: none
demo_state: "Switching map style and dragging the height slider never re-filter terrain (style switch < 100 ms), terrain filtering runs off the main thread with a progress indicator, and the filter itself is >=10x faster with byte-identical output — all confirmed by before/after measurements."
created: 2026-08-03
hash: f2e5dc04
---

# Wave 1: Terrain pipeline & filter performance

## Demo-State
Switching map style and dragging the height slider never re-filter terrain (style
switch < 100 ms), terrain filtering runs off the main thread with a progress
indicator, and the filter itself is ≥10× faster with byte-identical output — all
confirmed by before/after measurements.
*(This wave is not complete until this can be manually demonstrated.)*

## Success Criteria (measured, not impressions)

| Metric | Baseline (2026-08-03) | Target |
|--------|-----------------------|--------|
| Map style switch (satellite → streets) | full re-download + re-filter (~11 s at 2048²) | **< 100 ms**, no network fetch of terrain-RGB, zero filter runs |
| Height-slider drag | re-runs filter on every change | **zero** filter runs; interaction stays ≥ 30 fps |
| Hampel filter, 2048×2048 | 11,362 ms | **≤ 1,100 ms** (≥10×), and **0 ms blocking** the main thread |
| Filter output | — | **byte-identical** to the current implementation (parity test) |
| Initial load filter passes | 2 | **1** |

Baseline numbers come from benchmarking the exact inner loop of
`lib/terrainFilters.ts` (see the initiative doc). Re-measure the same way after each
feature; record real numbers in each feature doc's Verification section.

## Features
| # | Feature | Doc | Status | Depends on |
|---|---------|-----|--------|------------|
| 1 | fast-hampel-filter | .mdd/docs/09-fast-hampel-filter.md | complete | — |
| 2 | memoized-terrain-pipeline | .mdd/docs/10-memoized-terrain-pipeline.md | complete | — |
| 3 | terrain-filter-worker | .mdd/docs/11-terrain-filter-worker.md | complete | fast-hampel-filter, memoized-terrain-pipeline |
| 4 | renderer-runtime-tuning | .mdd/docs/12-renderer-runtime-tuning.md | complete | memoized-terrain-pipeline |

### 1. fast-hampel-filter
Rewrite `applyHampelFilter` in `lib/terrainFilters.ts` for speed with **identical
output**. Current cost per pixel: `get5x5KernelHeights` allocates a 25-element array,
`calculateMedian` copies-and-sorts it, `calculateMAD` allocates another array and
sorts again — ~4 allocations + 2 sorts per pixel.

Approach: reuse two preallocated 25-element `Float64Array` scratch buffers across the
whole image (no per-pixel allocation), and replace `Array.prototype.sort` with an
insertion sort over the fixed small buffer (far faster at n=25, no comparator call
overhead). Keep the exact same semantics: same boundary handling (`< 9` samples →
leave pixel untouched), same `k * (MAD + epsilon)` threshold, same
`ABSOLUTE_MAX_HEIGHT` pre-cap, same median convention for even-length sets.

**No UI change** — this replaces the existing "Hampel (Robust Outlier Filter)"
dropdown entry and stays the default, because results are unchanged.

Add a test runner (Vitest — the project currently has none) plus a **parity test**
that runs old and new implementations over several synthetic terrains (random,
constant, spike-laden, gradient) and asserts the `Float32Array`s are exactly equal.
"Faster" is not a claim we can make without proving output is unchanged. Include a
benchmark script that prints before/after timings at 512²/1024²/2048².

### 2. memoized-terrain-pipeline
Stop recomputing work whose inputs did not change. In **both** `MapCanvas.tsx` and
`CityscapeMap.tsx` (they share this structure):

- **Split the tile-loading effect.** Terrain-RGB depends only on `bbox`; the visual
  texture depends on `bbox` + `textureType`. Today one effect keyed on both
  re-downloads terrain and re-filters whenever style changes
  (`MapCanvas.tsx:484`). Split into two effects so a style change only re-fetches
  and swaps the visual texture.
- **Memoize the filtered heightmap** on `(terrainImageData, terrainWidth,
  terrainHeight, filterMethod)` — explicitly *not* on `heightExaggeration` or
  `useRealScale`. The displacement effect then reuses it, so slider drags do vertex
  math only.
- **Drop the duplicate filter/heatmap pass** — the work at `MapCanvas.tsx:446-473`
  and again at `:487-518` collapses into one memoized derivation. Also removes the
  runtime `require('@/lib/terrainFilters')` at `:489` (sync CommonJS require in a
  client component) in favour of the existing static import.

Keep min/max elevation and the heatmap texture derived from the same memo so they
never drift from the displacement data.

### 3. terrain-filter-worker
Move filtering off the main thread so the UI never freezes, regardless of terrain
size or device. A dedicated Web Worker owns `applyTerrainFilter`; `ImageData`'s
buffer is transferred (not copied) into the worker and the resulting `Float32Array`
transferred back. The worker reports progress (row batches) so the existing loading
state can show real percentage instead of an indefinite spinner.

Requirements: cancel/supersede in-flight work when `bbox` or `filterMethod` changes
again before completion (no stale results overwriting newer ones); fall back to
synchronous filtering if `Worker` is unavailable; never leave the UI stuck in a
loading state if the worker errors — surface the error and log it with context.

### 4. renderer-runtime-tuning
Cheap wins in the React Three Fiber setup, applied to both canvases:

- **Lazy-init the geometry refs.** `useRef(new THREE.PlaneGeometry(...))`
  (`MapCanvas.tsx:175`, `CityscapeMap.tsx:171`) evaluates its argument on every
  render, allocating and discarding a full geometry (up to ~1 M verts at resolution
  1024). Switch to a null-initialised ref populated in the existing effect.
- **`frameloop="demand"`** so an idle scene stops re-rendering at 60 fps. Must
  invalidate on OrbitControls change and while `autoRotate` is on (autoRotate needs a
  continuous loop — switch the mode with the toggle rather than breaking rotation).
- **Drop `preserveDrawingBuffer: true`** (`MapCanvas.tsx:657`), which forces the
  driver to retain the buffer every frame. JPEG/PNG export currently depends on it;
  replace with an on-demand capture (render, then read back in the same frame) so
  export keeps working — verify both exports still produce correct images.
- **Remove the per-pass `console.log`s** at `MapCanvas.tsx:247` and `:325` (they
  serialize large objects on every displacement).

Shadow-map size, dpr caps and `@2x`→`@1x` tile fetching are deliberately **not** in
this feature — they change visual output and belong to the "quality knobs" item in
`TODO.md`.

## Open Research
- Confirm the realistic stitched terrain size for typical bounding boxes in practice
  (the 2048² baseline assumes a full 4×4 tile grid) so the target timings are
  calibrated against what users actually hit.
- Confirm whether `CityscapeMap.tsx` can share the memoized-pipeline and worker code
  with `MapCanvas.tsx` via a common hook rather than duplicating it — the two files
  currently repeat this logic almost verbatim, and duplicating the fix would double
  the maintenance surface.
