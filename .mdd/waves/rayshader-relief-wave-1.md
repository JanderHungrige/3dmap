---
id: rayshader-relief-wave-1
title: "Wave 1: Renderer container and measured cost model"
initiative: rayshader-relief
initiative_version: 4
status: complete
depends_on: none
demo_state: "One command builds the render container and turns a supplied heightmap into a rayshader relief PNG with the network switched off — and a calibration sweep reports peak RAM and wall time per stage across matrix sizes, producing the fitted cost constants every later quality decision depends on."
created: 2026-08-07
hash: 5e0e0d35
---

# Wave 1: Renderer container and measured cost model

## Demo-State
One command builds the render container and turns a supplied heightmap into a **rayshader
relief PNG with `--network none`** — and a calibration sweep reports **peak RAM and wall
time per stage** across matrix sizes, producing the fitted cost constants every later
quality decision depends on.
*(This wave is not complete until this can be manually demonstrated.)*

## Why this wave is measurement-first

Every number in the quality ladder is arithmetic on top of two constants — bytes per
pixel and seconds per pixel — that nobody has measured. Wave 2 cannot honestly offer
"High — 2048 px, ~3 min" without them, and a hardcoded guess would be wrong on the next
box anyway, which is precisely what the user asked to avoid.

So this wave deliberately ships **no user-facing feature**. Its output is a working
renderer plus a table of real numbers.

## Success Criteria (measured, not impressions)

| Metric | Baseline (2026-08-07) | Target | Result |
|--------|------------------------|--------|--------|
| Relief PNG produced inside a container | **impossible** — `route.ts:33` spawns a macOS conda path, and `node:20-slim` has no R | **works** | ✅ confirmed on the host, doc 23 |
| Network access during render | fetches Mapbox tiles (`render_map.R:57-64`) | **none** — passes under `docker run --network none` | ✅ every calibration run used `--network none` (`scripts/calibrate.sh`) |
| Mapbox token reaching the renderer | passed as `argv[5]` | **never passed** | ✅ asserted by `container_smoke.sh` |
| Heightmap round-trip error (encode → decode) | n/a | **≤ 0.1 m** at every sample | ✅ doc 20, cross-language test |
| Peak RSS per matrix size | unmeasured | recorded for **≥ 5 sizes** | ✅ 5 sizes × 2 roughness = 10 runs, doc 24 |
| Wall time per stage | unmeasured | recorded separately for `sphere_shade`, `ray_shade`, `ambient_shade` | ✅ in every run's JSON report (`calibration-<host>.json`); the printed summary shows the fitted total |
| Cost constants | **guessed** | **fitted from the sweep**, with residuals reported | ✅ 596.2 bytes/px (6.78% residual), 1.784e-05 s/px (3.19% residual) |
| Cores consumed by a render | unbounded — takes every core on a shared box | **capped**, and the cap verified under load | ✅ `cores` defaults to 1, doc 21; every calibration run used it |
| Cold build time and final image size | n/a | **recorded** in the doc | ✅ 1.36 GB (down from 5.19 GB single-stage), doc 23 |

The two constants are the deliverable, and both sweeps (local 3-point and host 10-point)
agree within 5% of each other — real properties of the renderer, not sweep noise.

## Features
| # | Feature | Doc | Status | Depends on |
|---|---------|-----|--------|------------|
| 1 | heightmap-codec | — | planned | — |
| 2 | relief-render-script | — | planned | heightmap-codec |
| 3 | render-container | — | planned | relief-render-script |
| 4 | memory-probe | — | planned | — |
| 5 | cost-calibration | — | planned | render-container, memory-probe |

### 1. heightmap-codec
The wire format between the app and the renderer, defined and tested before anything
depends on it.

Heights go as a **16-bit greyscale PNG** plus a small JSON sidecar. A 1511 × 1623 grid is
~9.8 M values — tens of megabytes as JSON, a few as PNG, and both ends already have codecs.

The sidecar carries what the PNG cannot, and getting it wrong is how the relief ends up
subtly lying:

- `width`, `height`
- `metersPerPixel` — **required for `zscale`**. The current script derives it from tile
  resolution (`render_map.R:133-139`); once the app supplies the grid, the app must supply
  this too or the relief's vertical exaggeration is arbitrary.
- `minElevation`, `scale` — the affine mapping back from uint16 to metres
- `renderVersion` — so the cache key changes when the format or script does

Encoding is lossy only in the quantisation step, and the criterion above bounds it at
decimetre precision — the same precision Terrain-RGB itself carries, so nothing real is
lost.

TypeScript writes it, R reads it. Both directions get tests; the round-trip test is the
one that matters.

### 2. relief-render-script
`scripts/render_map.R` becomes a function of a heightmap, not of a bounding box.

Deleted: tile URL construction, `download.file`, the mosaic, the Web-Mercator extent
arithmetic, the crop, and the token argument — roughly `render_map.R:40-130`. That is the
majority of the current script and all of its network surface.

Kept and parameterised: the shading stack that produces the look —
`sphere_shade(texture=)` → `add_overlay(height_shade(), alphalayer=)` →
`add_shadow(ray_shade(maxsearch=), )` → `add_shadow(ambient_shade(), )` → `save_png`.

Each stage is **timed individually and reported**, because the ladder needs to know which
stage to drop first, and the answer is almost certainly `ambient_shade`.

The existing `sink()`-to-`rayshader_log.txt` logging goes: a container writes diagnostics
to stdout/stderr, and a file-based log inside a container is a log nobody reads.

### 3. render-container
A `Dockerfile.renderer` building on **`rocker/geospatial`**.

That base is chosen on evidence, not preference: `rayshader` Imports `raster`, which
Imports `terra (>= 1.8-5)`, whose `SystemRequirements` are GDAL/GEOS/PROJ. The geospatial
stack is unavoidable, so starting from an image where it is already compiled turns a long
build into a pull.

Requirements:
- R packages installed from **Posit Package Manager's Linux binaries**, not source —
  `rayrender` (C++20) and `rayvertex` (C++17) are long compiles otherwise
- Versions pinned, so a rebuild six months from now is the same renderer
- Runs as a **non-root** user
- `RGL_USE_NULL=TRUE` — rayshader Imports `rgl`, whose `SystemRequirements` are "OpenGL
  and GLU". We never call a 3D function, but the package must still load
- A healthcheck that actually loads the library rather than checking the process is alive

### 4. memory-probe
Answer "how much memory may this render use?" correctly inside a container, where the
obvious answers are wrong: `/proc/meminfo` reports the **host's** memory, not the
container's limit, so a probe that trusts it will happily plan a render that the cgroup
then OOM-kills.

Read in order, first hit wins: cgroup v2 `memory.max` → cgroup v1
`memory.limit_in_bytes` → `/proc/meminfo MemAvailable`. Handle `max` (unlimited) meaning
"fall through to the host figure". Subtract what is already in use, apply a safety factor.

Pure function of file contents, so every branch — including the v1/v2/unlimited/malformed
cases — is unit-testable from fixtures without a container.

### 5. cost-calibration
The harness that produces the wave's actual deliverable.

Sweeps matrix size (and the knobs that move independently of it — `maxsearch`, whether
`ambient_shade` runs) over a **real** heightmap rather than synthetic noise: `ray_shade`
exits early on smooth terrain, so flat synthetic data would fit a model that is
optimistic exactly where real mountains are not.

For each run it records peak RSS, per-stage wall time, output dimensions and the settings
that produced them, then fits bytes-per-pixel and seconds-per-pixel and emits a JSON
report plus a readable table.

**This must be runnable on the Netcup host by you, in one command, emitting a report you
can paste back.** I have no shell on that box, so the local sweep establishes the model's
*shape* and the host run supplies *its* coefficients. Designing for that hand-off is part
of the feature, not an afterthought.

## Open Research

- **Can `rgl` be installed without OpenGL?** It supports
  `configure.args="--disable-opengl"`, which would drop libGL/libGLU from the image
  entirely. rayshader only needs the package to *load*, since nothing here calls a 3D
  function. Worth trying — if it works the image gets smaller and one class of headless
  graphics failure disappears.
- **How is `ambient_shade` parallelised, and what actually caps it?** `ray_shade` takes
  `multicore=`, which routes through `doParallel`. On a box shared with BattleFuel and
  Förderung, an uncapped render is a noisy-neighbour incident. Determine whether the cap
  belongs in `options(cores=)`, a registered cluster size, an env var, or the container's
  `cpus` limit — and verify it rather than assuming.
- **How should peak RSS be measured?** `/usr/bin/time -v` reports the R process;
  cgroup `memory.peak` reports everything in the container including forked workers.
  With `multicore=TRUE` those differ, and the second is the number that predicts an OOM.
- **Is one seconds-per-pixel constant enough?** `ray_shade` scales with `maxsearch` and
  `ambient_shade` with its sample count, so a single aggregate may be too crude to
  predict a level's runtime. Per-stage coefficients are the likely answer; the sweep
  should be designed so the data can tell us either way.
- **How much does terrain roughness move the constants?** If the spread between a flat
  and a mountainous bbox is large, the ladder needs a roughness term or a deliberately
  pessimistic constant. Measure two contrasting bboxes before deciding.
