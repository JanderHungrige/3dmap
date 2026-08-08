---
id: 21-relief-render-script
title: Relief render script — rayshader as a function of a heightmap
edition: 3dmap2
initiative: rayshader-relief
wave: rayshader-relief-wave-1
wave_status: complete
depends_on: [20-heightmap-codec]
relates: [20-heightmap-codec, 22-memory-probe]
source_files:
  - scripts/r/relief.R
  - scripts/r/render_cli.R
routes: []
models: []
test_files:
  - scripts/r/tests/test_relief.R
  - lib/__tests__/reliefRenderCli.test.ts
data_flow: reads-existing
last_synced: 2026-08-07
status: complete
phase: all
mdd_version: 11
tags: [rayshader, r, hillshade, ray-shade, ambient-shade, timing, headless]
path: Export/Relief
integration_contracts:
  - from: 24-cost-calibration
    function: render_relief
    when: "the sweep needs per-stage timings"
satisfies_contracts:
  - from: 20-heightmap-codec
    function: read_heightmap_png
    when: "the renderer needs elevations in metres"
    status: done
    verified_at: "scripts/r/render_cli.R:47"
security_read_sites: []
known_issues: []
sister_projects: []
---

# 21 — Relief render script

## Purpose

`scripts/render_map.R` takes a bounding box and a Mapbox token, downloads tiles, mosaics
them, reprojects, crops, and *then* shades. This replaces it with a function of a
heightmap: shading only, no network, no token, no second projection.

It also makes the cost visible. Every stage is timed separately, because the quality
ladder needs to know which stage to drop first and the answer should come from
measurement rather than folklore.

## Architecture

```
read_heightmap_png()            doc 20 — already in rayshader orientation
   → resize_matrix()            only when the request is smaller than the source
   → sphere_shade(texture)
   → add_overlay(height_shade(), alphalayer)
   → add_shadow(ray_shade(maxsearch), )
   → add_shadow(ambient_shade(sunbreaks), )        optional — the expensive one
   → save_png()
```

Two files:

- `scripts/r/relief.R` — `render_relief()`, a pure-ish function returning the output path
  plus timings. No argument parsing, no `quit()`, so it is callable from tests and later
  from the service.
- `scripts/r/render_cli.R` — argument parsing and a JSON report on stdout. The thin shell
  the container and the calibration harness invoke.

## What is deleted from `render_map.R`

Roughly lines 40–130, which is most of it:

| Removed | Why |
|---------|-----|
| `lon2tile`/`lat2tile`, zoom derivation | the app already chose the extent |
| `download.file` of Terrain-RGB tiles | the whole network surface, and the Mapbox token argument with it |
| `terra::rast`, `sprc`, `mosaic`, `crop` | the second projection computation that had to agree with the app's |
| Web-Mercator extent arithmetic | ditto |
| `t(elmat)` + column reversal | moved into the codec (doc 20), so orientation is decided in exactly one place |
| `zscale` derived from tile resolution | now `meta$metersPerPixel`, supplied by whoever built the grid |
| `sink()` to `rayshader_log.txt` | a container logs to stdout/stderr; a file inside it is a log nobody reads |
| base64 stdout markers | the service returns a file path, not a string smuggled between markers |

## Parameters

`ReliefParams`, the knobs the quality ladder will move:

| Parameter | Default | Effect |
|-----------|---------|--------|
| `max_edge` | `0` (no resize) | downsample so the longest axis is at most this. The dominant cost control — everything below scales with pixel count |
| `texture` | `"imhof1"` | `sphere_shade` palette; the hypsometric look |
| `height_alpha` | `0.5` | `height_shade` overlay strength |
| `ray_maxsearch` | `300` | how far `ray_shade` traces. Cost is roughly O(n²·maxsearch) |
| `ray_sunaltitude` | `45` | sun elevation |
| `ray_sunangle` | `315` | sun azimuth — north-west, the cartographic convention |
| `ambient` | `TRUE` | whether ambient occlusion runs at all. The first thing a cheap level drops |
| `ambient_sunbreaks` | `24` | `ambient_shade` sample count, its own cost multiplier |
| `cores` | `1` | see below |

### Capping cores is not optional

`ray_shade` and `ambient_shade` read `options("cores")` and fall back to
`parallel::detectCores()` — verified in the installed package body, which reads
`if (is.null(options("cores")[[1]])) numbercores = parallel::detectCores()` before
`makeCluster`. Unset, a render takes **every core on the box**, which on a host shared
with BattleFuel and Förderung is a noisy-neighbour incident rather than a tuning
preference.

`render_relief()` therefore sets `options(cores = )` explicitly and restores the previous
value on exit. The default is deliberately **1**: the caller must opt into parallelism,
because the safe default on shared infrastructure is the quiet one.

## Business Rules

- **No network access.** Nothing in this file may fetch anything. The container test
  (doc 23) runs it under `--network none` to make that structural rather than a promise.
- **No Mapbox token.** It is not a parameter and cannot be passed.
- **Downsample, never upsample.** `max_edge` larger than the source is a no-op — shading
  beyond the heightmap's own grid invents detail that is not there.
- **Every stage is timed**, and the timings are part of the return value rather than
  something printed. The calibration harness consumes them.
- **`zscale` comes from `meta$metersPerPixel`.** Never guessed, never re-derived.
- **Errors are raised, not encoded in stdout.** The caller distinguishes success from
  failure by exit status.

## Data Flow

`meta$metersPerPixel` (doc 20) → `zscale` on `sphere_shade`, `ray_shade` and
`ambient_shade`. This is the value that makes vertical exaggeration correct; the previous
script computed it from tile resolution at `render_map.R:133-139`, which is exactly the
sort of independently-derived number this initiative removes.

## Security

No untrusted input, no network, no credentials. Paths come from the calling service, not
from a user.

## Known Issues

(none yet)

## Bugs

(none yet — populated by /mdd bug when issues are reported)
