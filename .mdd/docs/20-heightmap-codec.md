---
id: 20-heightmap-codec
title: Heightmap codec — the wire format between the app and the renderer
edition: 3dmap2
initiative: rayshader-relief
wave: rayshader-relief-wave-1
wave_status: complete
depends_on: []
relates: [21-relief-render-script, 11-terrain-filter-worker]
source_files:
  - lib/heightmapCodec.ts
  - scripts/r/heightmap.R
routes: []
models: []
test_files:
  - lib/__tests__/heightmapCodec.test.ts
  - lib/__tests__/heightmapCrossLang.test.ts
  - scripts/r/tests/test_heightmap.R
data_flow: reads-existing
last_synced: 2026-08-07
status: complete
phase: all
mdd_version: 11
tags: [heightmap, png, codec, terrain-rgb, rayshader, interchange]
path: Export/Relief
integration_contracts:
  - from: 21-relief-render-script
    function: read_heightmap_png
    when: "the renderer needs elevations in metres"
satisfies_contracts: []
security_read_sites: []
known_issues: []
sister_projects: []
---

# 20 — Heightmap codec

## Purpose

The renderer stops fetching its own tiles and is handed the app's filtered heightmap
instead (initiative decision, 2026-08-07). This is the format in between — defined and
tested before anything depends on it, because every later wave inherits its mistakes.

## Architecture

Elevations are packed into the **red and green channels of an 8-bit RGBA image**, high
byte first, and written as PNG. A small JSON sidecar carries what pixels cannot.

```
Float32Array heights (metres)
   → packHeights()      → RGBA bytes + HeightmapMeta      [pure, no I/O]
   → browser:  ImageData → canvas → toBlob('image/png')   [Wave 3]
   → node:     pngjs                                       [calibration harness]
   → R:        png::readPNG → unpack → matrix of metres
```

### Why RGB-packed rather than true 16-bit greyscale

A browser cannot write a 16-bit PNG with native APIs — `canvas` is 8 bits per channel.
Packing into two 8-bit channels keeps the encoder to `ImageData` + `toBlob`, with no
image library shipped to the client and no WASM.

It is also the scheme **Mapbox Terrain-RGB already uses**, which this project decodes in
`lib/tileStitcher.ts` — so the idea is already in the codebase's vocabulary rather than
being a new invention.

Blue is unused (0) and alpha is a constant 255. Alpha must stay opaque: a canvas with
non-opaque alpha premultiplies, which would corrupt the very bytes being smuggled through
it.

### The affine mapping

```
u16    = round((height_m - minElevation) / scale)
height = u16 * scale + minElevation
scale  = max(range / 65535, MIN_SCALE)      range = maxElevation - minElevation
```

`scale` is **adaptive, not fixed**. A flat city bbox gets millimetre precision; only a
bbox with kilometres of relief spends its whole budget. Fixing the scale at Terrain-RGB's
0.1 m would be worse on both ends — coarser than necessary for flat ground and unable to
represent more than 6553 m of range.

Round-trip error is bounded by `scale / 2`, so the ≤ 0.1 m criterion holds for any range
up to **13107 m**. No single bounding box comes close (Everest's own bbox spans roughly
3800 m), but the encoder asserts it rather than trusting that — silently losing precision
is exactly the sort of thing that shows up much later as a mysteriously flat relief.

## Data Model

`HeightmapMeta`, the JSON sidecar:

| Field | Why it exists |
|-------|---------------|
| `width`, `height` | grid dimensions; the PNG carries them too, but the reader should not have to trust two sources |
| `minElevation`, `scale` | the affine mapping back to metres |
| `metersPerPixel` | **required for `zscale`.** Without it the relief's vertical exaggeration is arbitrary. The current script derives it from tile resolution (`render_map.R:133-139`); once the app supplies the grid it must supply this too |
| `renderVersion` | bumped when the format or shading changes, so a cache key built from it invalidates automatically |

## Business Rules

- **Row 0 is north.** Top-left origin, row-major — the same convention as the source
  tiles and as `FilteredTerrain.heights` (`lib/useFilteredTerrain.ts:8-14`). Stated here
  because it is the contract every downstream orientation bug will be traced back to.
- **Alpha is always 255.** Never let the canvas premultiply.
- **Blue is reserved**, written as 0. It is a free byte if a future version needs a third
  significant digit.
- **NaN and non-finite heights clamp to `minElevation`** rather than wrapping to garbage.
  A hole in the tile data should read as low ground, not as a spike.
- **The encoder refuses a range it cannot represent** at ≤ 0.1 m rather than silently
  degrading.
- **Decoding is exact for every value the encoder produced** — this is a round-trip
  contract, and the test asserts it over real terrain rather than a handful of constants.
- **The sidecar must be serialised at full float precision.** `scale` is a small number
  whose low digits carry the whole mapping. This is not hypothetical: `jsonlite::toJSON`
  defaults to `digits = 4`, which rounded `scale` from `0.0076295` to `0.0076` and shifted
  the top of a 500 m range by **1.9 m**. `JSON.stringify` does not truncate, which is why
  the sidecar is written from the TypeScript side; any R code writing one must pass
  `digits = NA`.

## Two things the tests caught

Recording these because each was invisible to the side that caused it.

**A 4-digit serialiser, silently.** Both unit suites passed while the pair disagreed by
1.9 m — the encoder was right, the decoder was right, and the number between them lost
its low digits in transit. Only an assertion on R's returned values could see it. It is
the reason `heightmapCrossLang.test.ts` exists rather than trusting two green suites.

**A vector where a matrix was expected.** `img[, , 1]` drops to a plain vector when the
PNG is a single row or column, so `nrow()` returned `NULL` and the dimension guard
compared against `NA` instead of failing cleanly. Fixed by rebuilding the channel as an
explicit matrix. A 1-pixel-tall heightmap is not a real request, but the same drop
happens on any degenerate axis, and the failure mode was an obscure R error rather than
the guard's own message.

## API

```ts
export interface HeightmapMeta { … }
export interface PackedHeightmap { rgba: Uint8ClampedArray; meta: HeightmapMeta }

export function packHeights(
  heights: Float32Array, width: number, height: number,
  options: { metersPerPixel: number; renderVersion: string }
): PackedHeightmap

export function unpackHeights(rgba: Uint8ClampedArray, meta: HeightmapMeta): Float32Array
```

`unpackHeights` exists for the tests and for any future TypeScript consumer; the
production decoder is the R one. Keeping both sides in TypeScript is what makes the
round-trip testable without invoking R.

R side, `scripts/r/heightmap.R`:

```r
read_heightmap_png(png_path, meta_path) -> list(mat = <numeric matrix>, meta = <list>)
```

Returns the matrix already in **rayshader's orientation**, so the render script does not
repeat the transpose-and-flip that `render_map.R:124-126` currently does inline — one
place to get it wrong instead of two.

## Security

No external input. The renderer is not reachable from outside the docker network and the
encoder runs on the app's own data.

## Known Issues

(none yet)

## Bugs

(none yet — populated by /mdd bug when issues are reported)
