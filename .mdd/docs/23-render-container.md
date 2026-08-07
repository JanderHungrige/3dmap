---
id: 23-render-container
title: Render container — rayshader as an isolated, network-free sidecar
edition: 3dmap2
initiative: rayshader-relief
wave: rayshader-relief-wave-1
wave_status: active
depends_on: [21-relief-render-script]
relates: [21-relief-render-script, 22-memory-probe, 02-dockerfile]
source_files:
  - Dockerfile.renderer
routes: []
models: []
test_files:
  - scripts/r/tests/container_smoke.sh
data_flow: greenfield
last_synced: 2026-08-07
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

## The base image is forced, not chosen

`rocker/geospatial:4.4.2`, because the dependency tree leaves no alternative:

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
| `rocker/geospatial:4.4.2` | GDAL/GEOS/PROJ and a prebuilt `terra` |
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

This is correct for production, since the Hetzner host is amd64. It has one consequence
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

### Result (2026-08-07, emulated amd64 on Apple Silicon)

```
PASS rayshader loads
PASS runs as non-root (uid 10001)
PASS no Mapbox token in the environment
PASS rendered with --network none
PASS wrote a relief png (3161 bytes)
PASS reported per-stage timings
```

Image size **5.19 GB**, and the build log shows **19 binary installs, 0 source
compiles** — confirming the codename fix worked. Timings from this run are emulated and
deliberately not recorded as measurements.

### The smoke test's own bug, worth remembering

The first run reported `FAIL rayshader does not load`, and the library loaded perfectly
when checked by hand. The cause was `set -o pipefail` combined with `grep -q`: `grep -q`
exits at its first match, closing the pipe, so `docker run` died of SIGPIPE and the
pipeline reported failure **because the check had succeeded**. Every check now captures
output into a variable instead of piping into a short-circuiting reader.

Worth recording because the failure mode is inverted — the test fails when the thing it
tests works — and a half-hour of image debugging is the natural first response.

### And a second one, which only Linux could show

The first CI run passed three checks and failed the render. Cause: `mktemp -d` creates
mode **700** owned by the host user, while the container runs as uid 10001. On Linux that
is a plain permission denial.

macOS Docker Desktop hides this completely — its fuse bind mounts ignore uid, so the
identical script passed locally. The same bug would have met the calibration run on the
Hetzner host, which is exactly where it would have cost the most to diagnose. Both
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
