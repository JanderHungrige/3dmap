---
id: 23-render-container
title: Render container — rayshader as an isolated, network-free sidecar
edition: 3dmap2
initiative: rayshader-relief
wave: rayshader-relief-wave-1
wave_status: complete
depends_on: [21-relief-render-script]
relates: [21-relief-render-script, 22-memory-probe, 02-dockerfile]
source_files:
  - Dockerfile.renderer
routes: []
models: []
test_files:
  - scripts/r/tests/container_smoke.sh
data_flow: greenfield
last_synced: 2026-08-08
status: complete
phase: all
mdd_version: 11
tags: [docker, rayshader, rocker, sidecar, headless, gdal, network-isolation]
path: Export/Relief
integration_contracts: []
satisfies_contracts: []
security_read_sites: []
known_issues: []
sister_projects: []
---

# 23 — Render container

## Purpose

Package the renderer so it runs anywhere the app does, with no R toolchain on the host
and no way to reach the network. A sidecar rather than part of the Next.js image: the
app's build stays fast, a heavy C++ dependency tree stays isolated, and the renderer can
be memory-capped and restarted independently.

## Multi-stage: 5.19 GB → 1.36 GB

The single-stage version could not be pulled onto the host. Every attempt died mid-stream
at a *different* layer, with errors like `link .../unzip .../zipinfo: no such file or
directory` — containerd unpacks each layer **while streaming it**, so a truncated
download leaves a half-applied snapshot whose tar hardlinks point at files that were
never written. Three parallel downloads of a 5 GB image over a saturated link made that
likely rather than rare.

`rocker/geospatial` carries RStudio, the tidyverse and a full LaTeX install. None of it
shades a heightmap. The build stage keeps them; the runtime stage is `rocker/r-ver:4.4.2`
— same R version, same Ubuntu release (mandatory: the copied packages contain objects
linked against this distribution's libraries).

### The isolation that makes the copy safe

`.libPaths('/build/lib')` alone is **not** enough, and getting this wrong produced a
working build and a broken image. `.libPaths(x)` sets the path to
`unique(c(x, .Library.site, .Library))` — it *re-appends* the site library. With
rocker/geospatial's preinstalls still visible, `install.packages` saw `progress` (a
rayshader Import) as already present and never wrote it into `/build/lib`; the runtime
image then could not load rayshader at all.

`R_LIBS_SITE=/build/lib` empties `.Library.site` and forces every dependency to land in
the directory that gets copied. A load test in the builder — seeing only `/build/lib`,
exactly as the runtime stage will — now fails the build instead of the image.

### The runtime package list derives itself

The first attempt hardcoded the apt packages and was wrong within one build: it had been
derived by inspecting a *different* image, and missed `libwebpmux`, which `ragg` needs.

The builder now computes the list from the binaries that actually ship — `ldd` over every
`.so` under `/build/lib`, each library mapped back through `dpkg -S` — and hands the file
to the runtime stage. 110 packages on the current tree. It cannot drift, because it is
computed from the same directory that gets copied.

One detail that silently breaks this: `ldd` reports the usrmerge path `/lib/...` while
dpkg records `/usr/lib/...`, so without a rewrite the mapping matches almost nothing and
the list comes back near-empty. The `sed` is load-bearing.

Known gap: `ldd` sees *linked* libraries, not ones opened later via `dlopen` (GDAL's
format plugins, say). Nothing here calls GDAL, so it is theoretical for this renderer —
but it is why the smoke test renders a real heightmap rather than only loading the
library.

## The base image is forced, not chosen

`rocker/geospatial:4.4.2` **as the build stage**, because the dependency tree leaves no
alternative:

```
rayshader → Imports raster → Imports terra (>= 1.8-5)
                              SystemRequirements: GDAL (>= 2.2.3), GEOS, PROJ
```

The geospatial stack ships whether or not a line of our code calls it. Given that,
starting from an image where it is already compiled turns an unavoidable cost into a pull
instead of a long build.

This corrected an earlier assumption in the initiative doc, which claimed handing the
renderer a heightmap would let it drop GDAL. It does not. What the design still buys is
what mattered: no Mapbox token, **no network egress**, and no second projection
computation. Nothing in `scripts/r/` may call GDAL — if it starts to, the design has
drifted.

## Architecture

| Layer | Why |
|-------|-----|
| build: `rocker/geospatial:4.4.2` | GDAL/GEOS/PROJ and a prebuilt `terra` — for *installing*, not for running |
| runtime: `rocker/r-ver:4.4.2` | same R, same Ubuntu release, without RStudio/tidyverse/LaTeX |
| `libgl1-mesa-dev`, `libglu1-mesa-dev` | rayshader Imports `rgl`, whose SystemRequirements are "OpenGL and GLU". Nothing calls a 3D function, but the package must load |
| Posit Package Manager binaries | without it `rayrender` (C++20) and `rayvertex` (C++17) compile from source and the build takes tens of minutes |
| `RGL_USE_NULL=TRUE` | never create an rgl device; there is no GPU and no X server |
| non-root `renderer` uid 10001 | it only reads a heightmap and writes a PNG |
| `HEALTHCHECK` that loads rayshader | the failure worth catching is a missing system library, which a liveness check sails past |

`ENTRYPOINT` is `render_cli.R` (doc 21), so the container *is* the renderer — no shell
wrapper, no supervisor.

## Architecture note: amd64 only

`rocker/geospatial` publishes **no arm64 image** — its manifest is a single amd64 OCI
image, and pulling it on Apple Silicon fails with *"no matching manifest for
linux/arm64/v8"*.

This is correct for production, since the Netcup host is amd64. It has one consequence
that matters for this wave: on an Apple Silicon development machine the image builds and
runs **under emulation**, so it proves *correctness* and says nothing useful about
*speed*. Any timing taken locally is an artefact of QEMU.

That is not a workaround, it is the reason the calibration (doc 24) is designed to be run
on the host. A cost model fitted on emulated timings would be confidently wrong.

## Business Rules

- **No network.** The smoke test runs the container with `--network none`; a render that
  needs a network cannot pass. This makes the initiative's constraint structural rather
  than a promise in prose.
- **No Mapbox token.** Not an argument, not an env var, not present.
- **Non-root.**
- **Pinned base tag.** `4.4.2`, not `latest` — a rebuild months from now must be the same
  renderer, or the calibration constants stop describing it.
- **The healthcheck loads the library.** Anything weaker passes while the image is
  unusable.

## Verification

`scripts/r/tests/container_smoke.sh` — builds nothing, assumes the image exists, and
asserts the properties the wave promised:

1. `library(rayshader)` loads inside the image
2. a heightmap renders to a PNG **with `--network none`**
3. the process runs as a non-root uid
4. no Mapbox token is present in the environment

### Result (2026-08-08, multi-stage, emulated amd64 on Apple Silicon)

```
PASS rayshader loads
PASS runs as non-root (uid 10001)
PASS no Mapbox token in the environment
PASS rendered with --network none
PASS wrote a relief png (3161 bytes)
PASS reported per-stage timings
```

Image size **1.36 GB**, down from 5.19 GB. The relief PNG is byte-for-byte the same size
as the single-stage image produced, which is the point: smaller, not different. Timings
from this run are emulated and deliberately not recorded as measurements.

### The smoke test's own bug, worth remembering

The first run reported `FAIL rayshader does not load`, and the library loaded perfectly
when checked by hand. The cause was `set -o pipefail` combined with `grep -q`: `grep -q`
exits at its first match, closing the pipe, so `docker run` died of SIGPIPE and the
pipeline reported failure **because the check had succeeded**. Every check now captures
output into a variable instead of piping into a short-circuiting reader.

Worth recording because the failure mode is inverted — the test fails when the thing it
tests works — and a half-hour of image debugging is the natural first response.

### A third, and the reason this file no longer asserts on text

Building the multi-stage image, the smoke test reported `PASS rayshader loads` against an
image where rayshader **could not load at all**. `R -q -e` echoes the expression it runs
to stdout, so the check for `ok` matched the `cat('ok')` inside the echoed source. The
check had been vacuous from the moment it was written; it only became visible when an
image finally failed.

Every check now uses an **exit status** rather than matching output. Two of this script's
three false readings came from asserting on text, and exit codes cannot be fooled that
way.

### And a second one, which only Linux could show

The first CI run passed three checks and failed the render. Cause: `mktemp -d` creates
mode **700** owned by the host user, while the container runs as uid 10001. On Linux that
is a plain permission denial.

macOS Docker Desktop hides this completely — its fuse bind mounts ignore uid, so the
identical script passed locally. The same bug would have met the calibration run on the
Netcup host, which is exactly where it would have cost the most to diagnose. Both
`container_smoke.sh` and `calibrate.sh` now `chmod 777` their work directory.

The general lesson for this initiative: **a bind-mount permission test on macOS proves
nothing about the host.** Anything mounting a directory into the non-root renderer has to
be exercised on Linux before it is believed.

## Security

The container is reachable only on the internal docker network (wired in Wave 4), holds
no credentials, and cannot egress. Its inputs are files placed by the calling service.

`--network none` in the smoke test is what makes the last claim verifiable rather than
aspirational.

## Known Issues

(none yet)

## Bugs

(none yet — populated by /mdd bug when issues are reported)
