---
id: rayshader-relief-wave-4
title: "Wave 4: Deployed — the renderer on the box, and the old path retired"
initiative: rayshader-relief
initiative_version: 9
status: in_progress
depends_on: rayshader-relief-wave-3
demo_state: "Both containers roll out to dev and prod unattended through the existing cron, a single prod-hosted renderer serves both environments over a shared internal network with no published port, a 'crazy' render is proven not to disturb the neighbouring stacks on the 4 GB box, and the 2D poster path is gone."
created: 2026-08-09
hash: 9b865e46
---

# Wave 4: Deployed — the renderer on the box, and the old path retired

## Demo-State
Both containers roll out to dev and prod **unattended through the existing cron**, a
**single prod-hosted renderer** serves both environments over a **shared internal network
with no published port**, a **`crazy` render is proven not to disturb the neighbouring
stacks** on the 4 GB box, and the **2D poster path is gone**.
*(This wave is not complete until this can be manually demonstrated.)*

## What this wave finishes

Waves 1–3 built a renderer, a service, and a UI that paints relief on the mesh. All of it
works on a laptop and **none of it exists in a deployed environment**:
`deploy/compose.app.yml` has exactly one service, `app`, so `/api/relief/*` returns **503
renderer_unreachable** on both dev and prod. That is why Waves 2 and 3 are still open —
per project rule a wave does not close on a localhost demo, and until this wave lands
there is nowhere online to demonstrate them.

So this wave closes three waves, not one. Its verification is the initiative's, not just
its own.

## Decisions taken while planning (2026-08-09)

### One renderer, in the prod stack, reached by both environments

The box has **4 GB total**, shared with BattleFuel, Förderung and `3dmap-server`.
Deploying the renderer the way the app is deployed — once per environment — means two
containers at `mem_limit: 1500m`, **3 GB of caps on a 4 GB box**. That does not fit, and
the box already has one OOM kill in `dmesg` (initiative, 2026-08-04).

So there is **one** renderer, owned by the prod stack, and dev reaches it.

**The consequence, stated plainly:** the queue is concurrency-1 (doc 28), so a dev render
and a prod render now serialise against each other. A developer rendering at `crazy` makes
a prod user wait. That is accepted — it is the same trade that makes the memory work, and
the wait is *visible* rather than silent, because the UI already reports `queued` as a
stage (doc 32). What it must not become is invisible: the queue stays depth-limited so the
honest answer to a full queue is a refusal, not an unbounded wait.

Two other consequences worth naming: dev renders write into prod's cache volume — which is
**safe by construction**, since the cache key covers every pixel-affecting input (doc 26),
so a shared entry is a correct hit rather than a leak. And restarting the prod stack takes
dev's renderer with it for a few seconds.

### The mechanism is a shared network, not a published port

Each environment is a separate compose project (`COMPOSE_PROJECT_NAME`), so each gets its
own default network and **dev cannot resolve `renderer` by service name**. The obvious
workaround — publishing a host port — is explicitly forbidden by the local compose file's
own comment: *"NO ports mapping, deliberately … Wave 4 must not add one."* That constraint
is the whole initiative's network-isolation property and it stands.

The answer is an **external docker network** (`relief-net`), created once on the host and
joined by the renderer and by both app containers. Service-name DNS then works across
projects, `RELIEF_SERVICE_URL` keeps its `http://renderer:8000` default in both
environments, and the renderer still publishes nothing.

The renderer is kept out of the dev stack with a **compose profile** — `profiles:
["renderer"]` on the service, `COMPOSE_PROFILES=renderer` in `.env.prod` only. One compose
file, one service definition, no fork.

### The limits are measured on the box, not chosen from a doc

`mem_limit: 1500m` in the local compose was a placeholder with a note saying Wave 4 would
re-measure. Doc 24's sweep peaked at **1.34 GB for a 1408 px render alone**, and doc 28's
`callr` worker means a second R process beside the service. Wave 2 measured **295 MB peak
parent+child** on the host — but for a small fixture, not at `crazy`.

None of those is the number. The number comes from measuring free memory on the host with
every stack running, and peak RSS of the process *pair* at the top of the ladder.

### Everything of the old path goes

Route, script, button, branch, and the docs that still describe them. See feature 4.

## Success Criteria (measured, not impressions)

| Metric | Baseline (2026-08-09) | Target |
|--------|------------------------|--------|
| `/api/relief/capabilities` on dev and prod | **503 renderer_unreachable** — `deploy/compose.app.yml` has only an `app` service | 200 with a measured ladder, in **both** environments |
| Renderer containers on the box | 0 | **exactly 1**, in the prod stack, serving both |
| Published renderer ports | n/a | **zero** — `docker port` on the renderer returns nothing; reachable only on `relief-net` |
| Renderer rollout | manual `docker pull` | `auto-deploy.sh` pulls and rolls **both** services under the shared lock; a new renderer image reaches the host with no human action |
| Free memory on the host, all stacks up | **unknown — this is the number the cap must come from** | measured and recorded, with the cap derived from it |
| Peak RSS at `crazy`, service + worker | unmeasured (295 MB at a small fixture, wave 2) | measured on the host at the top of the ladder; the cap sits above it with headroom |
| Neighbour impact during a `crazy` render | unknown | BattleFuel, Förderung and `3dmap-server` all still answer HTTP throughout; **no new OOM kill in `dmesg`** |
| Cache volume | none deployed | named volume survives a redeploy — a rolled image does not cost a cold cache |
| End-to-end relief | localhost only | rendered and painted on **dev:3005**, then on **prod:3006**, through Nginx Proxy Manager |
| Poster route | `app/api/rayshader-render/route.ts`, 129 lines | deleted; no reference remains |
| `scripts/render_map.R` | 182 lines, unreferenced after the route goes | deleted |
| `viewMode` union | `'r3f' \| 'rayshader' \| 'cityscape'` | `'r3f' \| 'cityscape'`, and the 4 `rayshader*` state variables gone |
| `CLAUDE.md` / `RAYSHADER_SETUP.md` | both still call the route "a placeholder that generates fake SVG images"; `RAYSHADER_SETUP.md` predates the working script | accurate, or retired |
| Waves 2 and 3 | `complete` / `in_progress`, neither verified online | both verified on dev and prod and closed |

## Features
| # | Feature | Doc | Status | Depends on |
|---|---------|-----|--------|------------|
| 1 | relief-deploy-stack | [35](../docs/35-relief-deploy-stack.md) | complete | — |
| 2 | relief-resource-limits | [38](../docs/38-relief-resource-limits.md) | complete | relief-deploy-stack |
| 3 | relief-rollout | [37](../docs/37-relief-rollout.md) | complete | relief-deploy-stack |
| 4 | retire-poster-view | [36](../docs/36-retire-poster-view.md) | complete | — |

### 1. relief-deploy-stack
The renderer becomes a deployed service, once, without gaining a port.

`deploy/compose.app.yml` gains a `renderer` service modelled on the working local one:
the GHCR image rather than a build, `RGL_USE_NULL=TRUE`, the queue and cache environment
(`RELIEF_MAX_CORES=1`, `RELIEF_MAX_QUEUE`, `RELIEF_CACHE_DIR`), and a **named volume** for
the cache so a rolled image does not start cold.

Three things make it prod-only-but-shared:

- **`profiles: ["renderer"]`** on the service, with `COMPOSE_PROFILES=renderer` in
  `.env.prod` and absent from `.env.dev`. One file, one definition, and dev simply never
  instantiates it.
- **`relief-net`, an external network**, joined by the renderer and by *both* app
  services. Created once on the host (`docker network create relief-net`) and declared
  `external: true`, so compose fails loudly if the step was skipped rather than silently
  inventing a second network.
- **No `ports:`.** Asserted, not just intended — `docker port` on the renderer must return
  nothing, and the check belongs in the smoke script rather than in a reviewer's memory.

`RELIEF_SERVICE_URL` needs no value in either env-file: `http://renderer:8000` is already
the default (`lib/reliefProxy.ts:16`) and service-name DNS resolves across projects once
both are on `relief-net`.

`deploy/.env.dev.example` and `.env.prod.example` gain the new keys, and
`SERVER-SETUP.md` gains the one-time `docker network create`.

### 2. relief-resource-limits
The number, measured where it matters.

Three measurements, in order, because each depends on the last:

1. **Free memory on the host with everything running.** BattleFuel, Förderung,
   `3dmap-server` and both 3dmap2 stacks up. This is the budget, and it is currently
   unknown — every cap discussed so far has been arithmetic on top of a guess.
2. **Peak RSS of the pair at `crazy`.** The plumber process and the `callr` worker
   together, at the top of the ladder the host actually offers, native amd64. Doc 24's
   1.34 GB was the render alone at 1408 px; doc 28's harness already measures the pair.
3. **The neighbours, during that render.** All three sibling stacks answering HTTP
   throughout, and `dmesg` clean afterwards. A cap that keeps the renderer alive while
   killing a neighbour has failed.

`mem_limit` and `cpus` follow from (1) and (2) with stated headroom. `cpus: 1.0` stays
unless (3) says otherwise — the box has 2 vCore and the initiative is explicit that
`ray_shade` must not claim both.

Note the ladder is derived from the **cgroup limit** (doc 22), so setting `mem_limit` is
not just a safety rail: it is what the quality menu is computed from. Too low and the
user-visible maximum resolution silently drops; too high and the box OOMs. The
`capabilities` response is the read-out — record what dev and prod actually offer.

### 3. relief-rollout
Unattended, and not a second thing that can be quietly dead.

`auto-deploy.sh` pulls and `up -d`s **both** services rather than just `app`, inside the
existing `/tmp/docker-image-deploy.lock` — the host-wide lock whose absence made the
renderer image unpullable on 2026-08-08, four attempts and four extraction failures. The
renderer image is large and changes rarely, so the pull is a cheap no-op on almost every
tick; the profile means the dev invocation skips it entirely.

The crontab does not change: same two entries, same minute cadence. That is the point —
one mechanism, already proven, extended rather than duplicated.

`SERVER-SETUP.md` is brought up to date in the same pass. It still shows the pre-rollout
`crontab -e` instructions (recorded doc debt) and now also needs the
`docker network create relief-net` step from feature 1.

### 4. retire-poster-view
The old path goes entirely, and so do the documents describing it.

- `app/api/rayshader-render/route.ts` — 129 lines, the blocking POST that spawns a
  hardcoded macOS conda `Rscript` path. Dead in a container since the beginning.
- `scripts/render_map.R` — 182 lines. It fetches its own Mapbox tiles and re-derives zoom,
  mosaic and crop, which is precisely the duplicate computation the initiative removed.
  Leaving an unreferenced copy on disk invites someone to wire it back up.
- `app/page.tsx` — the "Generate Rayshader Map (High Quality)" button, the
  `viewMode === 'rayshader'` branch, and the four `rayshaderImage` / `rayshaderLoading` /
  `rayshaderError` state variables. `viewMode` narrows to `'r3f' | 'cityscape'`.
- **The docs that are actively wrong.** `CLAUDE.md` and `RAYSHADER_SETUP.md` both still
  describe the route as *"a placeholder that generates fake SVG images"*, which stopped
  being true before this initiative started, and `RAYSHADER_SETUP.md` predates the working
  script entirely. Retire it or rewrite it against what now exists.

This is a **user-visible removal**, called out in the initiative as a decision rather than
a surprise. The capability is not lost: the 3D view exports PNG and JPEG, so a poster is a
screenshot of a better scene.

**Not in this wave:** the satellite overlay control (`add_overlay(…, alphalayer=…)`),
deferred again — this wave is already infrastructure-heavy and the overlay is one
`relief_params` field whenever someone wants it.

## Where this stands (2026-08-09)

**All four features complete; the wave is open pending the online demo.**

| # | Feature | State |
|---|---------|-------|
| 1 | relief-deploy-stack | complete — doc 35 |
| 4 | retire-poster-view | complete — doc 36 |
| 3 | relief-rollout | complete — doc 37 |
| 2 | relief-resource-limits | complete — doc 38, cap measured 2026-08-09 |

**Feature 2 was measured on the host on 2026-08-09** and is closed. `MemAvailable` 2070 MB
against ~1171 MiB of neighbours across 12 containers, no swap, and **two** prior OOM kills
rather than the one on record. The budget bound binds:
`cap ≤ 2070 − 1024 ≈ 1046 MB`, taken as **1 GiB (`1073741824`)** — down from the
provisional 1536 MiB. The cost is stated rather than rounded away: **`crazy` falls from
1174 px to 883 px.**

That also corrected a dependency this wave had backwards. The plan made the cap wait on a
peak-RSS measurement (`cap = peak × 1.3`), but `derive_ladder()` sizes every level *from*
the cap, so a render fits by construction. Peak RSS validates the **cost model**, not the
ceiling — so it is a post-deploy confirmation, not a prerequisite.

**What stops this closing is the deploy itself**, which is the user's call and has not been
given. Nothing has been deployed and no host state has been changed.

### What was proven locally

Both compose projects were brought up for real, with the GHCR references retagged onto
local images: exactly one renderer, `docker port` empty, and `/capabilities` answering
through **prod:3106 and dev:3105** — the second crossing compose projects over
`relief-net` with nothing published. The response reported `source: cgroup-v2` with
`limit_bytes` equal to the `mem_limit`, confirming the cap really is the ladder's input.

That run found a bug that would have broken the deployed dev environment: **adding a
second network broke the app's published port.** Next.js standalone binds `$HOSTNAME`, and
with two networks that resolves to an arbitrary interface while the published port always
forwards to the default one. Prod happened to bind correctly and dev did not — a dead
environment with a normal-looking startup log. Fixed with `HOSTNAME: 0.0.0.0`.

It also killed a design idea: `mem_limit` **cannot** be a required compose variable.
Compose interpolates the whole file before profiles filter it, so `${RELIEF_MEM_LIMIT:?}`
made the *dev* stack — which has no renderer at all — refuse to render.

### Found after the fact — two things that change this wave's picture

**1. The auto-deploy cron may not be running.** `/var/log/3dmap2-deploy.log` has nothing
after 2026-08-08 00:27, yet CI published a new `:dev` image at 09:14 UTC that day. A real
image change should have logged a `Container ... Recreated` line. Feature 3 *extends* that
cron — it assumed it works — so **the wave's "unattended" demo-state cannot be claimed
until this is confirmed** with `sudo crontab -l | grep 3dmap` on the host.

**2. The box's OOM kills are 3dmap2's own fault**, and a 512 MiB `mem_limit` on the `app`
service is now on this branch (cherry-picked, `1ed0f75`). The dev container peaked at
**1.12 GiB** against prod's 129 MB, and no container on the box had any limit — so the
kernel killed box-wide and took a *battlefuel* container with it. Root cause is
`app/api/fetch-mapbox-buildings/route.ts`: hardcoded `ZOOM = 15`, no tile cap, bbox
unvalidated from the POST body, `Promise.all` over every tile. A 1° bbox is 12,834
concurrent fetches, and `calculateZoomLevel(bbox, maxTiles = 16)` already exists in
`lib/tileUtils.ts` and is never called. There is no `middleware.ts`, so the route is public
and unauthenticated. The cap contains the blast radius; **the route itself is still
unfixed** and is tracked separately. See `.mdd/ops/container-mem-limits.md`.

### What is left, in order

1. ~~Measure the box.~~ **Done 2026-08-09.** Cap set to `1073741824` in
   `.env.prod.example`; the host's real `deploy/.env.prod` still needs the same line.
2. `docker network create relief-net` (one-time, `SERVER-SETUP.md` §2b).
3. Merge W1–W4 to `dev-deployment`, verify relief end to end on **dev:3005**.
4. Merge to `main`, verify on **prod:3006**.
5. `scripts/measure-relief-limits.sh --render` at `crazy` — confirm the peak stays under
   1 GiB and `dmesg` gains no new line. This validates the 596.2 bytes/px cost model.
6. Close waves 2, 3 and 4 together.

## Open Research

- **What is actually free on that box?** Everything else here is arithmetic on top of this
  number and nobody has measured it with all five stacks up. Measure before choosing any
  cap; if the honest answer is "not enough for 1.5 GB", the ladder shrinks and that is a
  real product outcome to report rather than a number to fudge.
- **Does a dev render blocking prod matter in practice?** Concurrency 1 across both
  environments is what makes the memory work, and the wait is visible. But nobody has felt
  it yet. If it bites, the options are a priority queue or a second smaller renderer — both
  bigger than this wave. Decide from use, not in advance.
- **Does a multi-megabyte PNG survive Nginx Proxy Manager?** Polling is short and cheap,
  but `GET /jobs/:id/result` streams a `crazy`-sized image through NPM to the browser.
  Proxy buffering and body-size limits are exactly the kind of thing that works on
  localhost and fails at 2048². Test it at the top of the ladder, not at `low`.
- **Which side downsamples when the grid exceeds `max_edge`?** Carried from Wave 3 and now
  load-bearing: the filtered grid is tile-resolution (1511 × 1623 in the last real run) and
  `low` is ~0.15 · N. Downsampling in the browser changes the bytes that feed the cache
  key, so the same bbox at the same level must produce byte-identical input or the cache
  never hits — and with one renderer shared by two environments, cache hit rate is now a
  contention question as well as a speed one.
- **What does a `crazy` render cost the client?** Also carried from Wave 3: a PNG blob, a
  decoded bitmap and an uploaded texture can coexist briefly. Measure the peak on a
  mid-range machine and decide whether `createImageBitmap` with explicit release is needed.

## Notes

Merge posture: `feat/rayshader-relief-wave-3` already carries Waves 2 and 3, and Wave 4
branches from it. The whole stack merges to `dev-deployment` **once this wave's compose
wiring exists** — that is the condition Waves 2 and 3 were held open for. `main` follows
after prod verification.
