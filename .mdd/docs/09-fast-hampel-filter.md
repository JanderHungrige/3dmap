---
id: 09-fast-hampel-filter
title: Fast Hampel filter — same output, 11x faster
edition: 3dmap2
initiative: performance-optimization
wave: performance-optimization-wave-1
wave_status: complete
depends_on: []
relates: [10-memoized-terrain-pipeline, 11-terrain-filter-worker]
source_files:
  - lib/terrainFilters.ts
  - lib/__tests__/hampelReference.ts
  - lib/__tests__/terrainFixtures.ts
  - scripts/bench-terrain-filter.ts
  - vitest.config.ts
routes: []
models: []
test_files:
  - lib/__tests__/terrainFilters.parity.test.ts
data_flow: reads-existing
last_synced: 2026-08-03
status: complete
phase: all
mdd_version: 11
tags: [hampel, median-filter, mad, terrain, performance, vitest, benchmark]
path: Terrain/Filtering
integration_contracts: []
satisfies_contracts: []
security_read_sites: []
known_issues:
  - "Benchmark numbers are from one machine (Apple Silicon, node v23.1.0). They are a
    relative old-vs-new comparison, not an absolute budget for user hardware."
sister_projects: []
---

# 09 — Fast Hampel filter

## Purpose

`applyHampelFilter` was the single most expensive operation in the app: 11.4 s for a
stitched 2048×2048 terrain, entirely on the main thread. This feature makes it ~11×
faster **without changing a single output value**, so the speed-up carries no visual
or scientific risk. Moving it off the main thread (doc 11) and not re-running it
needlessly (doc 10) are separate features — this one is purely the inner loop.

## The cost that was removed

The original implementation allocated and sorted per pixel:

| Per-pixel work (original) | Cost |
|---------------------------|------|
| `get5x5KernelHeights` builds a fresh `number[]` and `push`es up to 25 values | 1 allocation, 25 pushes |
| `calculateMedian` copies with `[...values]` then `Array.prototype.sort(cmp)` | 1 allocation, ~156 comparator **calls** |
| `calculateMAD` builds a deviations array with `.map()` | 1 allocation |
| `calculateMedian` again on the deviations | 1 allocation, ~156 comparator calls |

That is ~4 heap allocations and 2 comparator-driven sorts for every one of 4.2 M
pixels — around 17 M short-lived arrays per full-resolution filter pass.

## What replaces it

Three changes, all in `lib/terrainFilters.ts`:

1. **One scratch buffer for the whole image.** A single 25-element `Float64Array`
   (`kernel`) is allocated per *call* and reused for every pixel. `gather5x5` clamps
   the neighbourhood rectangle to the image bounds and writes into it, returning the
   sample count — no per-pixel allocation, and no per-sample bounds test.

2. **Insertion sort instead of `Array.prototype.sort`.** At n ≤ 25 an insertion sort
   over a typed array beats the generic sort decisively: no comparator function call
   per comparison, no boxing, no allocation.

3. **MAD without a second sort.** This is where most of the remaining time went. Once
   the kernel is sorted ascending, the absolute deviations `|x_i − m|` are *already*
   two ordered runs — walking left from the median gives increasing deviations, and so
   does walking right. `medianAbsoluteDeviation` therefore finds the MAD with a
   two-pointer merge walk in linear time instead of sorting 25 values again. Both
   sorts collapse into one sort plus one linear pass.

Semantics deliberately unchanged: same `ABSOLUTE_MAX_HEIGHT` pre-cap during decode,
same `n >= 9` boundary rule (kept even though a 5×5 kernel clamped to bounds can
never yield fewer than 9 samples — it documents the intent), same
`k * (MAD + epsilon)` threshold with `k = 3.0` and `epsilon = 0.01`, same even-length
median convention (mean of the two middle values).

**No UI change.** This replaces the existing "Hampel (Robust Outlier Filter)"
dropdown entry and stays the default, because results are unchanged.

## Why parity is proven, not assumed

`lib/__tests__/hampelReference.ts` is a verbatim, frozen copy of the pre-optimization
implementation. The parity test runs both over five synthetic terrains
(random, constant, gradient, spike-laden, and one entirely above the absolute cap) at
six sizes including non-square, odd and 2×2, and asserts equality with `Object.is`
per element — bit-level, not `toBeCloseTo`. 39 tests total.

The reference file must never be "cleaned up"; its only value is being untouched.

## Verification

Test runner added: **Vitest** (`vitest.config.ts`, node environment — the filters are
pure array maths and need no DOM). `npm test` runs it.

```
✓ lib/__tests__/terrainFilters.parity.test.ts (39 tests)
  Test Files  1 passed (1)
       Tests  39 passed (39)
```

Benchmark (`npm run bench:filter`, best-of-3 per size, Apple Silicon, node v23.1.0,
"spikes" fixture):

|  size |     old |    new | speed-up |
|-------|---------|--------|----------|
|  512² |  597 ms |  52 ms |   11.5×  |
| 1024² | 2374 ms | 213 ms |   11.2×  |
| 2048² | 9273 ms | 809 ms |   11.5×  |

Against the wave's success criteria: target was ≤ 1100 ms and ≥ 10× at 2048² —
**809 ms at 11.5× meets both**, with byte-identical output.

Note on measurement: single-shot timing at 2048² was unusable (one run reported
2741 ms) because it was dominated by GC of the ~16 MB fixture buffers from the
preceding pass. The benchmark takes best-of-3 for that reason.

`npx tsc --noEmit` clean; `npm run lint` reports only the four pre-existing warnings
in `app/page.tsx`, `CityscapeMap.tsx` and `MapCanvas.tsx` (unrelated to this feature —
two of them are addressed by doc 10).

## Still on the main thread

809 ms is still 809 ms of frozen UI. That is not a gap in this feature — it is what
doc 11 (`terrain-filter-worker`) exists to fix. The two compose: the worker moves the
cost off the main thread, and this feature makes the cost small enough that the
progress indicator is brief.
