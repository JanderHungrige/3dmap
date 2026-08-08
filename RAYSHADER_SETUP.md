# Rayshader Setup

> **Superseded 2026-08-08.** This file used to be a conda/CRAN installation guide written
> before any of it existed, and every substantive claim in it had gone stale: the route
> was described as a placeholder returning fake SVGs, the recommendation was to install R
> locally via conda, and the suggested render call was `plot_3d()`. None of that is how
> this works. The content is replaced rather than deleted because `CLAUDE.md`, `TODO.md`
> and two initiative docs link here.

## How rayshader actually runs

There is no local R toolchain to set up, and none is wanted. The renderer is a
**separate container** — "Option 3" in the old version of this file, chosen deliberately
in the `rayshader-relief` initiative and built in its Wave 1.

- `Dockerfile.renderer` — multi-stage, `rocker/geospatial` to build, `rocker/r-ver:4.4.2`
  to run. 1.36 GB. Published to `ghcr.io/janderhungrige/3dmap-renderer` by
  `.github/workflows/build-renderer.yml`.
- `scripts/r/` — the renderer itself: `render_cli.R` (entry point), `relief.R` (the
  shading stack), `heightmap.R` (the wire format), `memory.R` (cgroup-aware budget),
  `fit_cost_model.R` (the quality ladder).
- **No GPU, and none needed.** The script is 2D only — `sphere_shade` →
  `height_shade` overlay → `ray_shade` → `ambient_shade` → `save_png`. `RGL_USE_NULL=TRUE`
  stays set; nothing may reintroduce `plot_3d`/rgl.
- **No network, and no Mapbox token.** The container takes a heightmap and returns a PNG.
  It runs under `--network none`, and `scripts/r/tests/container_smoke.sh` asserts both.

## Running it

```bash
scripts/r/tests/container_smoke.sh <image>
```

```bash
Rscript scripts/r/tests/test_heightmap.R
```

The calibration sweep must be run on the real host — Apple Silicon runs this amd64 image
under QEMU and measured **7.7× slower**, so a local timing is not a measurement:

```bash
scripts/calibrate.sh <image> [output.json]
```

## Where the real documentation lives

| Topic | Doc |
|-------|-----|
| The plan, the host, the product decisions | `.mdd/initiatives/rayshader-relief.md` |
| Heightmap wire format (16-bit PNG + JSON sidecar) | `.mdd/docs/20-heightmap-codec.md` |
| The shading script and its per-stage timings | `.mdd/docs/21-relief-render-script.md` |
| Reading the container's real memory budget | `.mdd/docs/22-memory-probe.md` |
| The container, and why it is multi-stage | `.mdd/docs/23-render-container.md` |
| The measured cost constants | `.mdd/docs/24-cost-calibration.md` |

`app/api/rayshader-render/route.ts` is **dead code** as of this writing — it spawns a
hardcoded macOS conda path. It is deleted in `rayshader-relief` Wave 2 and replaced by
proxy routes to the renderer service.
