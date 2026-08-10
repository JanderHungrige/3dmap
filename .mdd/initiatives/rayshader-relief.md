---
id: rayshader-relief
title: Rayshader relief — server-side rendering, painted on the live terrain
status: active
version: 9
hash: 6e02bbea
created: 2026-08-07
---

# Rayshader relief

## Overview

Make the rayshader render work on the Netcup host, and turn its output into something
you can actually move around in: the shaded relief becomes a **texture on the existing
three.js terrain mesh**, so zooming, panning and orbiting are the OrbitControls the app
already has — smooth by construction, with no new viewer to build.

Generation may take minutes. Navigation must never wait for it.

### The host, precisely (corrected 2026-08-07 — was mislabelled "Hetzner")

Netcup VPS, Nuremberg — **2 vCore, 4 GB DDR5 ECC RAM, 128 GB NVMe**, 2.5 GBit interface.
Shared with BattleFuel, Förderung and `3dmap-server`.

4 GB total, split across four-plus stacks, is genuinely tight — this is not a rounding
detail, it is the reason `usable_bytes()` (doc 22) reads the container's actual cgroup
limit instead of a guess, and why `cores` defaults to **1** (doc 21) rather than letting
`ray_shade` claim both vCores. It also means the renderer image itself (~5 GB) is a
non-trivial fraction of disk, though disk has not been the binding constraint in practice
(128 GB NVMe, 111 GB free as of 2026-08-07).

Two data points worth carrying forward, both `next-server` OOM kills that `dmesg` still
shows — unrelated to this initiative, but confirmation the box's memory ceiling is real
and has already been hit twice, not once:

- **2026-08-04 10:04:53** — killed at ~2.67 GB RSS (anon-rss 2672952 kB).
- **2026-08-04 was not the only one.** **2026-08-07 22:43:01** — a second kill, ~2.56 GB
  RSS (anon-rss 2561436 kB), found 2026-08-09 while running `scripts/measure-relief-limits.sh`
  on the host. Not previously recorded here. Same signature both times: `next-server`
  killed under `docker-...scope`, cpuset/cgroup differ (different container each time),
  global OOM. Worth tracking whether a third recurs — two in four days is a pattern, not
  a one-off.

## Where this actually stands (measured 2026-08-07)

The feature looks implemented and cannot run in production. Two independent blockers:

| Blocker | Location | Consequence |
|---------|----------|-------------|
| The R binary path is a hardcoded macOS conda path | `app/api/rayshader-render/route.ts:33` (plus `R_LIBS_USER`, `R_LIBS`, `PATH` at `:47-53`) | `spawn` fails immediately inside the container — the path does not exist on Linux |
| The runtime image is `node:20-slim` | `Dockerfile:17` | No R, no rayshader, no GDAL/PROJ/GEOS for `terra` |

Two things are better than expected, and they shape the whole plan:

- **`scripts/render_map.R` is 2D-only.** `sphere_shade` → `height_shade` overlay →
  `ray_shade` shadow → `ambient_shade` shadow → `save_png`. There is no `plot_3d`, no rgl
  3D window, and the route already sets `RGL_USE_NULL=TRUE`. **No GPU is required at
  all** — which is exactly why this is viable on a small box. The cost is pure CPU and
  RAM.
- **It already crops to the bbox in EPSG:3857**, the same projection the app's terrain
  texture uses. The extent needed to line up with the mesh's UVs is already being
  computed.

The gap against the requirement is the display, not the render: the result is shown as a
plain `<img>` (`app/page.tsx:578`). There is no zoom or pan today, smooth or otherwise.

### Where the time goes

The last local run (`rayshader_log.txt`) built a **1511 × 1623** matrix from 20 tiles at
zoom 13. Cost is concentrated in two calls, and both scale badly:

- `ray_shade(maxsearch = 300)` — roughly O(n² · maxsearch)
- `ambient_shade()` — the most expensive call in the script by a wide margin

That is the lever the quality ladder pulls on.

## Product Decisions (settled with the user, 2026-08-07)

- [x] **What gets the smooth zoom/pan?** The relief becomes a **terrain texture** on the
      existing 3D mesh — a new entry in the Texture dropdown, exactly the integration
      shape doc 16 (`no-texture-mode`) already established. Navigation is the existing
      OrbitControls. No second viewer.
- [x] **Where does R run?** A **separate sidecar container** on the same host, reachable
      only on the internal docker network. Keeps the Next.js image small and its builds
      fast, isolates a heavy C++ dependency tree, and lets the renderer be memory-capped
      and restarted independently. This is "Option 3" from the project's own
      `RAYSHADER_SETUP.md`.
- [x] **How long may it take?** Minutes are acceptable — so the transport is an
      **asynchronous job with polling**, not a blocking request. A blocking POST would be
      killed by Nginx Proxy Manager and by `fetch` long before the render finished.
- [x] **The user chooses the cost.** A **render quality** control with five levels —
      `low`, `mid`, `high`, `very high`, `crazy` — defaulting to **high**.
- [x] **The look is rayshader's own.** The relief **replaces** the satellite texture
      rather than blending with it: the signature rayshader image is the hypsometric
      tint plus ray-traced shadows and ambient occlusion — `sphere_shade(texture=…)` →
      `height_shade` overlay → `add_shadow(ray_shade)` → `add_shadow(ambient_shade)`,
      which is exactly the stack `render_map.R` already runs. A satellite overlay is kept
      as an *optional* extra control (`add_overlay(…, alphalayer=…)`), off by default,
      because it is one parameter and some of the best-known rayshader maps use it.
      *(Interpretation of "the famous rayshader look" — say so if you meant the satellite
      composite as the default instead.)*
- [x] **Shade from the app's filtered heightmap**, not from tiles the service fetches
      itself. This is the lower-mismatch answer by a wide margin — see below.
- [x] **Retire the 2D poster view.** Chosen on performance and stability grounds — see
      below.
- [x] **Cache: size-capped LRU** on a named volume, default 2 GB, overridable by env.
      Key includes a render-version string so changing the R script invalidates
      everything automatically; writes are atomic (temp file + rename) so a killed render
      cannot leave a half-PNG that later reads as a cache hit.
- [x] **The quality ladder is derived from measured memory at runtime**, not hardcoded —
      see below.
- [x] **One renderer for both environments, owned by the prod stack** (added 2026-08-09,
      while planning Wave 4). Deploying it per-environment like the app would put two
      containers at ~1.5 GB on a 4 GB box already shared with three other stacks. Dev
      reaches it over a shared external docker network (`relief-net`) rather than a
      published port, so the no-egress, no-ports property survives. The accepted cost is
      that concurrency 1 now spans both environments: a dev render makes a prod user wait,
      visibly (the UI reports `queued`). Sharing the cache is safe — the key covers every
      pixel-affecting input.

## Why "shade from the app's heightmap" is the low-risk answer

The app already computes a filtered heightmap (`useTerrainData` → `FilteredTerrain`:
`heights`, `width`, `height`) and displaces the mesh from it. Two independent sources of
mismatch disappear if the service is handed that array instead of fetching its own tiles:

1. **Elevation agreement.** The mesh is displaced from *filtered* heights (Hampel or
   capping, docs 09/11). A service fetching raw Terrain-RGB would shade spikes the mesh
   does not have — shading and geometry disagreeing on the same screen.
2. **Extent agreement.** Today the service re-derives zoom, tile range, mosaic and crop
   independently (`render_map.R:40-120`). Any drift between that and the app's own
   stitching lands as a misaligned texture. Sharing the array makes the extent identical
   by construction rather than by two computations agreeing.

Note the filtered heightmap is at **tile resolution**, not `meshResolution` — the mesh
samples it bilinearly. So this gives the relief *more* detail than the geometry, which is
the right way round: shading is what carries detail the mesh cannot.

**Correction (2026-08-07, verified against the installed package tree).** An earlier
version of this doc claimed the decision lets the container drop GDAL. **It does not.**
`rayshader` Imports `raster`, which Imports `terra (>= 1.8-5)`, whose
`SystemRequirements` are `GDAL (>= 2.2.3), GEOS, PROJ`. The geospatial stack is in the
image whether or not a single line of our code calls it.

What the decision *does* still buy — and this was always the point:

- **No Mapbox token in the render container**, and no credential to leak from it.
- **No network egress at all.** It takes an array and returns a PNG; it can run with
  `--network none`, which is a property worth asserting in a test.
- **No second projection/crop computation** that has to agree with the app's.

What it does **not** buy: a smaller or faster-building image. Since GDAL arrives anyway,
the right base is **`rocker/geospatial`**, which ships GDAL/PROJ/GEOS and a prebuilt
`terra` — turning an unavoidable cost into a build step already done for us rather than a
long compile.

Transport: the heightmap is large (a 1511 × 1623 grid is ~9.8 M values). It is sent as a
**16-bit encoded PNG** rather than JSON — lossless at decimetre precision, a few MB
instead of tens, and both ends already have PNG codecs.

## Why the 2D poster view goes

Chosen for performance and stability, as asked:

- It is the only remaining consumer of the **blocking** `/api/rayshader-render` request,
  which cannot survive the proxy timeouts a multi-minute render implies. Keeping it means
  maintaining a second transport that is known-broken for the stated wait budget.
- Poster output is deliberately *huge*; texture output is capped (see below). Supporting
  both doubles the peak-RAM envelope on a box whose headroom is the binding constraint.
- It doubles the cache footprint for the same bbox.
- The capability is not actually lost: the 3D view already exports PNG and JPEG, so a
  poster is a screenshot of a nicer scene.

This is a **user-visible removal** — the "Generate Rayshader Map (High Quality)" button
and the `viewMode === 'rayshader'` branch both go. Called out here so it is a decision
rather than a surprise; it is reversible.

## The quality ladder is measured, not hardcoded

Per the user: free memory must be measured **every time**, because this may later run on
a differently-sized box. So the levels are computed at runtime, not baked in.

The service exposes a `capabilities` endpoint reporting what it measured and what it will
therefore offer. Three inputs bound the ladder, and the smallest wins:

| Bound | Why it binds |
|-------|--------------|
| **Available memory** | Read from the cgroup limit inside the container (`memory.max`, falling back to v1 and to `/proc/meminfo MemAvailable`), times a safety factor. Divided by a *measured* bytes-per-pixel constant to give the largest safe matrix edge. |
| **Client GPU texture limit** | The output is a WebGL texture. `MAX_TEXTURE_SIZE` is commonly 4096–8192 — rendering beyond it is wasted work that then fails to upload. The browser reports its own limit and the request is capped by it. |
| **Source resolution** | Shading beyond the heightmap's own grid invents detail that is not there. |

Wave 1's real deliverable is the **bytes-per-pixel and seconds-per-pixel constants**,
fitted from actual runs — without them the memory model is a guess wearing a formula.
Levels are then derived as fractions of the resulting maximum, with `high` deliberately
*not* the maximum so the default leaves headroom:

`low` ≈ 0.15 · N · `mid` ≈ 0.3 · N · **`high` ≈ 0.5 · N (default)** · `very high` ≈ 0.75 · N · `crazy` = N

Each level is offered to the user with its **resolution and estimated time**, so "crazy"
is an informed choice rather than a dare.

## Open Product Questions

(none — all settled 2026-08-07)

## Waves

| Wave | File | Demo-state | Status |
|------|------|------------|--------|
| Wave 1 | waves/rayshader-relief-wave-1.md | One command builds the render container and turns a supplied heightmap into a rayshader relief PNG with the network switched off — and a calibration sweep reports peak RAM and wall time per stage across matrix sizes, producing the fitted cost constants every later quality decision depends on. | complete |
| Wave 2 | waves/rayshader-relief-wave-2.md | The app can ask for a render and get one back: `capabilities` reports the memory it measured and the levels it will offer, POST returns a job id, polling reports progress, the PNG arrives, only one render runs at a time, and an identical request is served instantly from cache. | complete |
| Wave 3 | waves/rayshader-relief-wave-3.md | Choosing "Rayshader Relief" and a quality level (each shown with its resolution and estimated time) and pressing Render paints the shaded terrain — rendered from the app's own filtered heightmap — onto both mesh variants in provably correct orientation and extent, and the scene orbits, zooms and pans smoothly throughout, including while a render is running. | planned |
| Wave 4 | waves/rayshader-relief-wave-4.md | Both containers deploy to dev and prod unattended through the existing cron, a single prod-hosted renderer serves both environments over a shared internal network with no published port, memory and CPU limits measured on the box keep a "crazy" render from disturbing the other stacks, and the 2D poster path is removed. | planned |

Wave 1 is the foundation and deliberately front-loads **measurement**: the box is shared
with BattleFuel, Förderung and `3dmap-server`, its free headroom is not currently known,
and the whole ladder is derived arithmetic on top of two constants that only a real run
can supply. Waves 2 and 3 are the service and the UI. Wave 4 is the deploy, last because
the earlier waves can be exercised on the host by hand.

## Constraints that shape every wave

- **No GPU, and none needed.** Nothing in the plan may reintroduce `plot_3d`/rgl.
  `RGL_USE_NULL=TRUE` stays.
- **The box is shared.** A render must not be able to starve or OOM the neighbours.
  Container `mem_limit` and `cpus` are requirements, not tuning.
- **Concurrency 1.** One render at a time, queued. A small box cannot do better and
  should not try.
- **Alignment is a correctness property, not a detail.** `render_map.R` transposes and
  flips the matrix for rayshader's convention (`t(elmat)`, then column reversal). The
  saved PNG must map onto the mesh's UV space exactly — a mirrored or 90°-rotated relief
  is the most likely failure mode of this entire initiative, and it looks plausible
  enough to ship by accident. Wave 3 asserts it explicitly.
- **`frameloop="demand"` (doc 12).** Applying the texture is not a repaint on its own;
  it needs `invalidate()`, the same as every other texture swap.
- **The render service never reaches the network.** It receives a heightmap and returns a
  PNG — no tile fetching, no Mapbox token, no egress; it should run under
  `--network none`. GDAL/PROJ/GEOS are unavoidably *present* (via rayshader → raster →
  terra) but nothing of ours may call them: if a wave finds itself projecting or fetching
  tiles in the service, the extent-agreement argument above has been lost and the design
  has drifted.
- **Navigation must stay smooth while a render is in flight.** The render happens in
  another container; nothing on the main thread may block on it. Polling is cheap and
  must not invalidate the frame loop.
- **Memory is measured on every start, never assumed.** A hardcoded resolution cap is a
  bug on any host but the one it was written for.

## Notes

`RAYSHADER_SETUP.md` predates the working script — it still describes the route as "a
placeholder that generates fake SVG images", which is no longer true. It should be
rewritten or retired as part of this initiative.

A sister project, `3dmap-server` (FastAPI, on hold, `/Users/jwh/Code/3DMap`), was
considered as a home for the render service and rejected for now: reviving a paused
service to host an R process adds a second thing to maintain without making the R process
any easier to run.
