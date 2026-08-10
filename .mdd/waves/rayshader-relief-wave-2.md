---
id: rayshader-relief-wave-2
title: "Wave 2: The render service — capabilities, jobs and cache"
initiative: rayshader-relief
initiative_version: 6
status: complete
depends_on: rayshader-relief-wave-1
demo_state: "The app can ask for a render and get one back: `capabilities` reports the memory it measured and the levels it will offer, POST returns a job id, polling reports progress, the PNG arrives, only one render runs at a time, and an identical request is served instantly from cache."
created: 2026-08-08
hash: b3a6697a
---

# Wave 2: The render service — capabilities, jobs and cache

## Demo-State
The app can ask for a render and get one back: **`capabilities` reports the memory it
measured and the levels it will offer**, POST returns a **job id**, polling reports
**progress**, the PNG arrives, **only one render runs at a time**, and an **identical
request is served instantly from cache**.
*(This wave is not complete until this can be manually demonstrated.)*

## What this wave turns into a service

Wave 1 ended with a command line. `render_cli.R` takes `--heightmap`, `--meta`, `--out`
and a handful of tuning flags, and it works — verified on the host under
`--network none`. What it cannot do is be *called by the app*: there is no address, no
way to hand it a heightmap that arrived over HTTP, no way to ask how long a render will
take before committing to it, and no way to avoid doing the same render twice.

This wave adds exactly that layer and nothing above it. **No UI.** The texture, the
dropdown entry and the mesh alignment are Wave 3; this wave finishes when the transport
is demonstrably correct without a single pixel changing on screen.

The Next.js side is included because the demo-state says *"the app can ask"* — the
sidecar is reachable only on the internal docker network, so the browser can never talk
to it directly and a proxy is part of the transport rather than part of the UI.

## Decisions taken while planning (2026-08-08)

- **The HTTP layer is R `plumber`, in the renderer container.** One container, one
  language, and `capabilities` can call `derive_ladder()` in-process rather than shelling
  out to R to answer a question R already knows. The cost is real and named below: plumber
  is single-threaded, so the queue is not a convenience — it is what keeps the process
  answering `/jobs/:id` while a render is running.
- **Job state is in memory; only the cache is durable.** A restart loses in-flight jobs
  and the client re-submits. This is cheap because of the cache: a re-submit of a render
  that had already *finished* is a hit, not a re-render. Persisting job records would buy
  correctness only for the narrow window where a render completes and the container dies
  before the client polls.
- **Progress is observed, not predicted.** `render_relief()` already times
  `sphere_shade`, `ray_shade` and `ambient_shade` separately; the job reports which stage
  it is in. A percentage derived from the fitted seconds-per-pixel would look smoother and
  would lie whenever the box is busy — and the box is shared with three other stacks.
  The estimate belongs in `capabilities`, *before* the user commits, where it is honestly
  labelled a prediction.

## Success Criteria (measured, not impressions)

| Metric | Baseline (2026-08-08) | Target |
|--------|------------------------|--------|
| Reaching the renderer from the app | **impossible** — `route.ts:31` spawns `/Users/jwh/miniconda3/envs/3dmap/bin/Rscript`, a path that exists on one laptop | an HTTP call on the internal docker network |
| `capabilities` response | does not exist | reports measured `usable_bytes`, its `source` (cgroup v2 / v1 / meminfo), `bound_by`, and five levels each with `max_edge` and `estimated_seconds` |
| Ladder arithmetic | `derive_ladder()` divides by bytes-per-pixel **without subtracting** the 189.5 MB fitted intercept (doc 24 known_issue) | intercept subtracted; unit test asserts a small-budget case the current code gets wrong |
| Render transport | blocking POST — killed by NPM and by `fetch` long before a multi-minute render finishes | POST returns a job id in **< 500 ms** regardless of render size |
| Poll responsiveness **during** a render | n/a | `GET /jobs/:id` answers in **< 200 ms** while a 1024² render is in flight, on **1 vCore** |
| Progress detail | none | the reported stage changes at least twice during a render, and matches the stage timings in the final report |
| Concurrency | unbounded | **exactly one** render process at a time — asserted by submitting 3 jobs at once and observing serial execution and peak RSS consistent with one render |
| Cache hit | n/a | an identical second request returns the PNG in **< 200 ms** without spawning a render |
| Cache correctness | n/a | changing **any** input that changes the pixels (heightmap bytes, `metersPerPixel`, any `relief_params` field, `renderVersion`) produces a miss |
| Cache bound | n/a | volume stays under the configured cap (default **2 GB**) across an eviction sweep; a killed render leaves **no** readable partial entry |
| Network egress from the renderer | none (wave 1) | still none — the service passes its smoke test under `--network none` |
| Mapbox token in the renderer | never passed (wave 1) | still never passed — asserted |

## Features
| # | Feature | Doc | Status | Depends on |
|---|---------|-----|--------|------------|
| 1 | quality-ladder | [25](../docs/25-quality-ladder.md) | complete | — |
| 2 | relief-cache | [26](../docs/26-relief-cache.md) | complete | — |
| 3 | relief-service-api | [27](../docs/27-relief-service-api.md) | complete | quality-ladder |
| 4 | render-job-queue | [28](../docs/28-render-job-queue.md) | complete | relief-service-api, relief-cache |
| 5 | app-relief-client | [29](../docs/29-app-relief-client.md) | complete | relief-service-api, render-job-queue |

### 1. quality-ladder
The arithmetic that decides what the user is allowed to ask for, corrected and given a
shape the app can render as a menu.

Two pieces:

**The intercept bug.** `derive_ladder()` (`scripts/r/fit_cost_model.R:84`) computes
`by_memory <- usable_bytes / bytes_per_pixel`. The fitted model is
`bytes = intercept + bytes_per_pixel · pixels`, and the host measured that intercept at
**189.5 MB** — R's own footprint plus the library load, which is paid before a single
pixel is shaded. Dividing without subtracting it overstates the safe pixel count, and the
overstatement is worst exactly where it matters: on a small budget. Against the 1–1.5 GB
container limit doc 24 recommends for Wave 4, this is a 13–19% error in the wrong
direction. Fix: subtract the intercept, floor at zero, and refuse to offer a ladder at
all when the remaining budget cannot cover the smallest level.

**The payload.** Each of the five levels (`low` 0.15 · `mid` 0.3 · **`high` 0.5,
default** · `very high` 0.75 · `crazy` 1.0) is reported with its `max_edge`, its pixel
count, and an `estimated_seconds` from the fitted **1.784e-05 s/px** — so the initiative's
requirement that *"'crazy' is an informed choice rather than a dare"* is satisfied by data
rather than a warning label. `bound_by` (`memory` / `texture` / `source`) travels with it,
because "why is the maximum only this?" is the first question the number provokes.

The estimate must be labelled as an estimate at the wire level, not just in the UI, and
it must carry the constants it was computed from — a stale coefficient shipped to a new
box is otherwise invisible.

### 2. relief-cache
A size-capped LRU on a named volume, so the second identical request costs nothing.

**The key is the whole feature.** Anything that changes the output pixels and is not in
the key ships a silently wrong PNG — and a shaded relief is exactly the kind of image
that looks plausible when it is wrong. The key covers: a content hash of the heightmap
bytes, `metersPerPixel`, `minElevation`/`scale`, every field of `relief_params`
(`max_edge`, `texture`, `height_alpha`, `ray_maxsearch`, `ambient`, `ambient_sunbreaks`),
and `renderVersion` — so changing the R script invalidates everything automatically
rather than by anyone remembering to.

Writes are **atomic**: render to a temp file on the same filesystem, `rename()` into
place. A render killed by the OOM killer or a container restart must not leave a
half-written PNG that a later read treats as a hit. This is the failure mode the initiative
calls out and it is one `rename` away from impossible.

Eviction is least-recently-used against a byte cap (default 2 GB, env-overridable),
swept on write rather than on a timer — a timer is a second thing that can be dead
without anyone noticing.

### 3. relief-service-api
The plumber surface. Five endpoints, and the boundary rules that keep the container
honest.

| Method | Path | Returns |
|--------|------|---------|
| GET | `/capabilities` | measured memory, its source, `bound_by`, the five levels, the cost constants |
| POST | `/render` | `202` + a job id — immediately, never after the render |
| GET | `/jobs/:id` | `queued` / `running` (+ stage) / `done` / `failed` (+ message) |
| GET | `/jobs/:id/result` | the PNG bytes, or `409` if the job is not done |
| GET | `/health` | loads the rayshader library, as doc 23's healthcheck already does |

`/capabilities` takes the client's WebGL `MAX_TEXTURE_SIZE` as a query parameter, because
the ceiling is per-client and the server cannot know it — `derive_ladder()` already has
the `max_texture_px` argument waiting for it.

The heightmap arrives on `POST /render` as the Wave 1 wire format: a 16-bit greyscale PNG
plus its JSON sidecar (doc 20). The service decodes with `read_heightmap_png()` and
validates the sidecar **before** enqueuing — a malformed `metersPerPixel` discovered
three minutes into a render is a wasted three minutes on a box that has none to waste.

Constraints inherited and non-negotiable: `RGL_USE_NULL=TRUE` stays; the service binds
only to the internal docker network; it takes no Mapbox token and makes no outbound
request. `scripts/r/tests/container_smoke.sh` grows cases for the service, still run
under `--network none`.

### 4. render-job-queue
Concurrency 1, and the reason plumber can still answer while a render runs.

plumber serves requests on a single R thread. A render invoked in that thread blocks
every poll for its entire multi-minute duration — the client cannot distinguish a render
in progress from a dead container. So the render executes in a **background R worker**
and the plumber process only accepts, tracks and reports. Which mechanism (`callr`,
`future`/`promises`, or a detached `Rscript`) is open research below; the requirement is
the measurable one in the criteria table: `< 200 ms` polls during a 1024² render on one
vCore.

The queue is depth-limited and strictly serial. The initiative is explicit — *"a small
box cannot do better and should not try"* — and the calibration numbers agree: 1.34 GB
peak at 1408², against a container that Wave 4 will cap at 1–1.5 GB. Two concurrent
renders is an OOM, not a slowdown.

Progress comes from the stage boundaries `render_relief()` already times. The worker
emits a marker as each of `sphere_shade`, `ray_shade` and `ambient_shade` begins; the
job record carries the current stage and the elapsed time of the ones that finished.
`ambient_shade` dominates, so a client that shows only a spinner will look stuck for most
of the render — reporting the stage is what makes the wait legible.

Terminal jobs are reaped after a bounded TTL so a long-running container does not
accumulate job records for renders nobody collected.

### 5. app-relief-client
The Next.js half: the app can ask, and gets an answer.

**Correction, 2026-08-08.** This section originally said
`app/api/rayshader-render/route.ts` would be deleted here. That contradicted the same
wave doc's "not in this wave: no removal of the 2D poster view" two paragraphs later, and
it contradicted the initiative, which stages the poster removal in Wave 4 *precisely
because it is user-visible*. It also rested on a wrong premise: the route is only dead in
a container. On a machine with the conda R environment present — including the developer's
— the "Generate Rayshader Map" button still works today, and its replacement does not
arrive until Wave 3 paints relief on the mesh.

So nothing is removed in this wave. The old route, the button and the
`viewMode === 'rayshader'` branch all keep working; Wave 4 retires them together, as
planned.

What this feature adds are routes that proxy to the sidecar over the internal network — the browser
must never learn the renderer's address, and the renderer must never be reachable from
outside the compose network:

- `GET  /api/relief/capabilities` — forwards the client's `MAX_TEXTURE_SIZE`
- `POST /api/relief/render` — forwards the encoded heightmap, returns the job id
- `GET  /api/relief/jobs/[id]` — status and stage
- `GET  /api/relief/jobs/[id]/result` — streams the PNG

Plus a typed client module: submit, poll with backoff, retrieve, cancel-on-unmount. It is
a plain async module with the fetch layer injected, so the whole submit → poll → done
sequence is unit-testable against a stub without a container — the same shape doc 11's
worker protocol already uses in this codebase.

The renderer's base URL comes from an environment variable with a compose-network
default, never a literal. `docker-compose.yml` gains the `renderer` service (image from
GHCR, the named cache volume, `RGL_USE_NULL=TRUE`); the deploy-side limits and the cron
rollout are Wave 4's.

**Not in this wave:** no Texture-dropdown entry, no `THREE.Texture`, no mesh painting, no
removal of the 2D poster view. Wave 2 is demonstrated with `curl` and a browser devtools
network tab.

## Where this stands (2026-08-08)

All five features are built, documented and tested; the wave is **not** closed. Every
clause of the demo-state is demonstrable locally, and the open research questions are all
answered:

| Question | Answer |
|----------|--------|
| How does plumber background a job on 1 vCore? | `callr` — already in the image, `future` is not, and a detached script gives up the process handle an OOM kill makes essential. Measured ~18 ms polls during a render (doc 28). |
| Where does `MAX_TEXTURE_SIZE` come from? | `gl.capabilities.maxTextureSize` on the three.js renderer the app already owns, reached with `useThree`. Not a throwaway canvas (doc 29). |
| Is the cache key complete? | Closed and *enforced*: an unclassified `relief_params()` field raises at key time. The one exclusion, `cores`, is proven by rendering at 1 and 2 cores and comparing sha256 (doc 26). |
| What poll interval leaves `frameloop="demand"` alone? | Client backs off 1s -> 2s -> 5s and is abortable (doc 29). The frame-loop half genuinely needs Wave 3's UI to answer. |

**One thing blocked closing it; now resolved.** `compose_smoke.sh` ran clean 2026-08-08
after two fixes surfaced by running it for real: `platform: linux/amd64` on the renderer
service (`rocker/geospatial` has no arm64 manifest — the build was not slow, it was
*impossible* on Apple Silicon without this), and the driver targeting the app container's
own hostname rather than `127.0.0.1` (Docker sets `HOSTNAME` to the container id; Next.js
standalone binds to exactly that interface). All 9 driver checks passed: capabilities
through the proxy, a full render tracked through 4 stages, the PNG served with its type
intact, an instant cache hit, and the cache-hit collection-by-key path.

**Closed 2026-08-08 — verified on the Netcup host, not just localhost.**
`queue_smoke.sh` against the pushed branch's GHCR image, native amd64: submit **170 ms**
(the emulated 570 ms was largely QEMU overhead, not the render), poll latency up to
**66 ms** with none over 200 ms, and **peak parent+child memory of 295 MB** against the
1500 MB cap doc 28 tested under — comfortably inside doc 24's recommended 1-1.5 GB Wave 4
range for this fixture size. All 13 queue-smoke checks and all 9 compose-smoke checks
passed. Every clause of the demo-state is demonstrated on real infrastructure.

Two host hiccups along the way, both environmental rather than code: the checkout failed
to overwrite `scripts/r/*` files left root-owned by an earlier container run (`sudo
chown -R`, then `git checkout -- scripts/r`), and the host user was not in the `docker`
group (added, needed a fresh login). Neither reflects anything wrong with this wave's
code — recorded here so the next wave's host session doesn't re-diagnose it.

## Open Research

- **How does plumber run a job in the background on one vCore?** `callr::r_bg` spawns a
  whole second R process — clean isolation, but it pays R's ~190 MB startup footprint
  twice and that intercept is already the thing the ladder had to correct for.
  `future` + `promises` integrates with plumber's async support but the `multicore` plan
  is unsafe under some server setups and `multisession` is `callr` again by another name.
  A detached `Rscript` with the job record on disk sidesteps both and gives up in-process
  state. Decide by measuring the poll latency and the peak RSS of the *pair*, not by
  reading documentation — the box has 4 GB and three neighbours.
- **Where does the browser's `MAX_TEXTURE_SIZE` come from?** `derive_ladder()` takes
  `max_texture_px` and defaults it to 4096, but nothing in the app reads
  `gl.getParameter(gl.MAX_TEXTURE_SIZE)` today. Establish whether the existing
  react-three-fiber renderer already exposes it (doc 12 tunes that renderer), and settle
  whether it is a `capabilities` query parameter, a field on the render request, or both
  — the ladder shown to the user and the ladder enforced on submit must be derived from
  the same number.
- **Is the cache key complete?** Enumerate every input that reaches a pixel and prove the
  list is closed rather than asserting it: heightmap content hash, the full sidecar,
  every `relief_params` field, `renderVersion`. A missing input is not a cache bug, it is
  a *wrong image served fast*, and the relief is plausible enough to be believed. The
  test that matters mutates one input at a time and asserts a miss for each.
- **What is the right poll interval, and does it disturb the frame loop?** The scene runs
  `frameloop="demand"` (doc 12) and the initiative requires navigation to stay smooth
  while a render is in flight. A poll that triggers a React state update on every tick
  may cause repaints for no visual change. Determine the interval (and whether backoff
  is needed) against a render that actually takes minutes, not a stubbed one.

## Notes

`CLAUDE.md` still describes this route as *"a placeholder that returns fake SVGs"* and
still names the host as Hetzner. Both are wrong — the initiative corrected the host to
Netcup on 2026-08-07, and the route runs a real script that merely cannot be reached.
The same is true of `RAYSHADER_SETUP.md`. Deleting the route in feature 5 is the natural
moment to fix both.
