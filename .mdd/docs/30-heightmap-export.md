---
id: 30-heightmap-export
title: Heightmap export — the app writes the wire format
edition: 3dmap2
initiative: rayshader-relief
wave: rayshader-relief-wave-3
wave_status: complete
depends_on: [20-heightmap-codec, 29-app-relief-client]
relates: [20-heightmap-codec, 29-app-relief-client, 11-terrain-filter-worker, 33-relief-texture-pipeline]
source_files:
  - lib/geoDistance.ts
  - lib/reliefRequest.ts
  - components/MapCanvas.tsx
  - components/CityscapeMap.tsx
routes: []
models: []
test_files:
  - lib/__tests__/reliefRequest.test.ts
  - lib/__tests__/geoDistance.test.ts
  - lib/__tests__/heightmapCrossLang.test.ts
data_flow: .mdd/audits/flow-heightmap-export-2026-08-08.md
last_synced: 2026-08-08
status: complete
phase: all
mdd_version: 11
tags: [heightmap, png-encode, canvas, wire-format, zscale, rayshader, geodesy]
path: Export/Relief
integration_contracts: []
satisfies_contracts: []
security_read_sites: []
known_issues: []
sister_projects: []
---

# 30 — Heightmap export

## Purpose

Wave 1 defined the wire format and Wave 2 built the service that consumes it. Nothing has
ever **written** it: `packHeights()` had no caller outside its own test, nothing encoded
its RGBA to PNG bytes, and `metersPerPixel` — which the sidecar validator requires and
rayshader uses as `zscale` — was computed nowhere in the app.

This feature is the producer. It turns a `FilteredTerrain` into exactly the
`{ heightmapPng, meta }` pair `submitRender()` expects, as a pure function with no React
and no network, so the whole export path is assertable in Vitest and against real R.

## Architecture

```
FilteredTerrain (heights, width, height)   BoundingBox
        │                                       │
        └───────────────┬───────────────────────┘
                        ▼
              buildReliefRequest()
                        │
          ┌─────────────┼──────────────────┐
          ▼             ▼                  ▼
   packHeights()   metersPerPixelForBbox()  encode(rgba, w, h)
   (doc 20)        (lib/geoDistance.ts)     (injected PngEncoder)
          │             │                  │
          └─────────────┴──────────────────┘
                        ▼
            { heightmapPng: Blob, meta: ReliefMeta }
                        ▼
              submitRender()  (doc 29)
```

Three seams, each chosen so the untestable part is as small as possible:

**The encoder is injected.** `PngEncoder` is `(rgba, width, height) => Promise<Blob>`.
Production passes `encodePngViaCanvas`; tests pass a `pngjs` encoder. This is not
ceremony — jsdom has no canvas implementation, so an encoder hard-wired to
`document.createElement('canvas')` would make the entire export path untestable in this
repo's Vitest setup. It is the same injection idiom `createReliefClient()` already uses
for `fetch` and `sleep` (doc 29).

**`calculateDistanceMeters` moves to `lib/`.** It currently exists twice, byte-identical,
in `MapCanvas.tsx:32` and `CityscapeMap.tsx:52` — the latter's docblock literally reads
"EXACT COPY from MapCanvas". Both carry a dead `avgLat` binding that is computed and never
read. Adding a third caller to a duplicated function is how the two views drift, so it is
extracted first and both components import it.

**The meta needs no adapter.** `HeightmapMeta` (doc 20) and `ReliefMeta` (doc 29) are
structurally identical, so `packHeights().meta` feeds `submitRender()` directly. A
field-by-field copy would be one more place to drift.

## Data Model

`ReliefRequest`, the output shape:

| Field | Type | Source |
|-------|------|--------|
| `heightmapPng` | `Blob` (`image/png`) | `encode(packed.rgba, w, h)` |
| `meta.width` / `meta.height` | number | `FilteredTerrain` |
| `meta.metersPerPixel` | number | `metersPerPixelForBbox(bbox, width)` |
| `meta.minElevation` / `meta.scale` | number | derived adaptively by `packHeights` |
| `meta.renderVersion` | string | caller-supplied; part of the cache key |

## Business Rules

- **`metersPerPixel` is measured east-west at the bbox's centre latitude**, divided by the
  grid width. Measured justification is in the data-flow doc: across a 1° bbox the centre
  value sits within **0.94 %** of either edge, and within **0.09 %** for a city-sized 0.1°
  bbox. A sub-1 % `zscale` error is a sub-1 % change in shadow length. It is also the
  number `MapCanvas` already uses for vertical scale, so relief and geometry agree by
  construction rather than by coincidence.
- **Alpha stays 255.** `packHeights` already writes it; the encoder must not composite,
  scale, or premultiply. A non-opaque pixel corrupts the elevation payload.
- **PNG only, lossless.** No `toDataURL('image/jpeg')`, no quality argument. The bytes are
  data, not a picture.
- **Row order is preserved end to end**: row 0 = north, in the array, in the PNG, and in
  the sidecar's interpretation. This is the first link of the alignment chain doc 34
  proves.
- **The grid is passed through unchanged.** No resampling, no smoothing, no clamping
  beyond what the filter already did — the mesh and the relief must be displaced and
  shaded from the same numbers.
- **Encoding is async and off the main thread where possible.** `OffscreenCanvas` +
  `convertToBlob()` when available, falling back to a detached `<canvas>` + `toBlob()`. A
  1500² grid is ~9 M pixels; doing that synchronously on the main thread would drop frames
  the initiative requires to stay smooth.

## Data Flow

See `.mdd/audits/flow-heightmap-export-2026-08-08.md`. In short: `FilteredTerrain` comes
from the filter worker at tile resolution and is currently consumed only by the two
`TerrainMesh` variants; this feature adds a second consumer that transforms nothing.
`metersPerPixel` is genuinely new — nothing computed it before.

## Dependencies

- **20-heightmap-codec** — `packHeights`, `HeightmapMeta`, the RG byte layout, and the
  round-trip fidelity constant.
- **29-app-relief-client** — `ReliefMeta`, and `submitRender()` as the consumer of this
  feature's output.

## Security

The encoder handles only app-internal numeric data — no user-supplied paths, no network,
no credentials. `renderVersion` is caller-supplied and reaches the R cache key, but it is
set by app code rather than user input and the service hashes it rather than interpreting
it as a path.

## Known Issues

(none)

## Bugs

(none yet — populated by /mdd bug when issues are reported)
