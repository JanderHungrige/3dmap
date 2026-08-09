---
id: 35-relief-deploy-stack
title: Relief deploy stack — one renderer, two environments, no published port
edition: 3dmap2
initiative: rayshader-relief
wave: rayshader-relief-wave-4
wave_status: complete
depends_on: [06-deploy-compose-envfiles, 23-render-container, 29-app-relief-client]
relates: [06-deploy-compose-envfiles, 07-auto-deploy-cron, 23-render-container, 37-relief-rollout, 38-relief-resource-limits]
source_files:
  - deploy/compose.app.yml
  - deploy/.env.dev.example
  - deploy/.env.prod.example
  - deploy/SERVER-SETUP.md
routes: []
models: []
test_files:
  - scripts/r/tests/deploy_compose_check.sh
data_flow: reads-existing
last_synced: 2026-08-09
status: complete
phase: all
mdd_version: 11
tags: [docker-compose, deployment, profiles, docker-network, sidecar, network-isolation, netcup]
path: Deploy/Relief
integration_contracts: []
satisfies_contracts: []
security_read_sites: []
known_issues: []
sister_projects: []
---

# 35 — Relief deploy stack

## Purpose

`deploy/compose.app.yml` has exactly one service, `app`. Everything Waves 1–3 built is
therefore invisible online: `/api/relief/*` returns **503 renderer_unreachable** on both
dev and prod, which is why Waves 2 and 3 are still open. This feature puts the renderer on
the box — once, for both environments, without giving it a port.

## Architecture

```
        ┌──────── relief-net (external) ────────┐
        │                                        │
  3dmap-dev_app ──┐                              │
                  ├──► renderer:8000  (prod stack, profile "renderer")
  3dmap-prod_app ─┘                              │
        │                                        │
        └────────────────────────────────────────┘

  3dmap-dev  project: app                    :3005 ─► NPM
  3dmap-prod project: app + renderer         :3006 ─► NPM
  renderer:  no ports, no egress, named cache volume
```

Three mechanisms, each solving a specific problem:

**`profiles: ["renderer"]` — one definition, prod only.** The service is declared once and
instantiated only when `COMPOSE_PROFILES=renderer` is set, which happens in `.env.prod`
and not in `.env.dev`. No forked compose file, no duplicated service block, and the dev
invocation of `auto-deploy.sh` simply never sees it.

**`relief-net`, an external network — reachability without a port.** Each environment is
its own compose project (`COMPOSE_PROJECT_NAME`), so each gets its own default network and
**dev cannot resolve `renderer` by service name**. The obvious fix — publishing a host port
— is forbidden by the initiative's network-isolation property and by the local compose
file's own comment (*"Wave 4 must not add one"*). A shared external network gives
cross-project service-name DNS with nothing published. It is declared `external: true`, so
compose fails loudly if the one-time `docker network create relief-net` was skipped rather
than quietly inventing a second network.

**No `depends_on`.** Tempting, and wrong here: a `depends_on` pointing at a profiled
service behaves inconsistently across compose versions when the profile is inactive, which
would break the *dev* stack — the one that does not have a renderer. It is also
unnecessary, because an unreachable renderer is already a designed, typed outcome
(`renderer_unreachable`, doc 29) that the UI reports as a sentence. The app must tolerate
a renderer that is starting, restarting or absent, and it does.

## Data Model

New env-file keys, all with the same value in both environments except where noted:

| Key | dev | prod | Why |
|-----|-----|------|-----|
| `COMPOSE_PROFILES` | *(unset)* | `renderer` | The only thing that makes the renderer prod-only |
| `RENDERER_IMAGE` | `3dmap-renderer` | `3dmap-renderer` | GHCR repo name, separate from the app image |
| `RENDERER_TAG` | `dev` | `main` | Matches `build-renderer.yml`'s branch→tag mapping |
| `RELIEF_MEM_LIMIT` | — | `1610612736` | **Bytes**, provisional until doc 38 measures it |
| `RELIEF_CPUS` | — | `1.0` | 2 vCore box; `ray_shade` must not claim both |
| `RELIEF_MAX_QUEUE` | — | `4` | Depth-limited so a full queue refuses rather than hangs |
| `RELIEF_CACHE_MAX_BYTES` | — | `2000000000` | The initiative's 2 GB default, made explicit |

`RELIEF_SERVICE_URL` is deliberately **absent**: `http://renderer:8000` is already the
default in `lib/reliefProxy.ts:16`, and once both apps are on `relief-net` that name
resolves in both environments. A literal here would be a second place to be wrong.

## Business Rules

- **`RELIEF_MEM_LIMIT` is in bytes, and the prod env-file must set it explicitly.** An
  interpolated `mem_limit` is cast to an integer, so `1500m` fails where a literal `1500m`
  would work. The cap matters more than usual because it is what the quality ladder is
  derived from (doc 22 reads the cgroup limit), on a box with 4 GB, three neighbours and
  one OOM kill already on record. It carries a **provisional** default of 1.5 GiB rather
  than being a required variable — see the verification section for why a required
  variable is not possible here — and `deploy_compose_check.sh` enforces that the prod
  env-file sets it rather than leaning on that default.
- **The renderer publishes nothing.** No `ports:` key, and the check is automated rather
  than left to review — `docker port` on the renderer must return empty.
- **The cache is a named volume.** A rolled image must not cost a cold cache; the whole
  point of the LRU (doc 26) is that the second identical request is free.
- **`restart: unless-stopped`**, matching `app`. A renderer that dies mid-render should
  come back for the next one.
- **The image comes from GHCR, never a build.** `build-renderer.yml` already builds and
  smoke-tests it; building on the host would put a multi-gigabyte compile on a 2 vCore box
  that is serving traffic.

## Data Flow

No application data flows change. This is deployment topology: the same
`app → /api/relief/* → renderer:8000` path Wave 2 built, now resolvable in a deployed
environment.

## Dependencies

- **06-deploy-compose-envfiles** — the compose/env-file pattern being extended.
- **23-render-container** — the image, its `EXPOSE 8000`, healthcheck and env defaults.
- **29-app-relief-client** — the proxy routes and the `http://renderer:8000` default.

## Security

The renderer stays unreachable from outside the host: no published port, no ingress
through Nginx Proxy Manager, and it takes no Mapbox token. `relief-net` is an internal
docker bridge — joining it does not expose anything to the internet. The app remains the
only route in, and it is the only container with credentials.

## Verification (2026-08-09)

Run locally as two real compose projects against the real images, not just
`docker compose config`: `docker network create relief-net`, then the prod stack (app +
renderer) and the dev stack (app only), with the GHCR references retagged onto locally
built images so the exact image strings were exercised.

- **Exactly one renderer**, in the prod project. `docker port` on it returned **empty** —
  the no-ports property holds in the deployed topology, not just in the source YAML.
- **Both apps reached it.** `GET /api/relief/capabilities` returned a full ladder through
  `:3106` (prod) *and* through `:3105` (dev), the second one crossing compose projects
  over `relief-net` with nothing published.
- **The cap drives the ladder, confirmed on the wire:** the response reported
  `"source":"cgroup-v2","limit_bytes":1610612736` — exactly the `mem_limit`. Doc 22's
  cgroup read works in a deployed container, which is what makes doc 38's measurement
  meaningful rather than decorative.
- `deploy_compose_check.sh`: **11/11**.

### Two bugs this found, both invisible to `docker compose config`

**Adding a second network broke the app's published port.** Next.js standalone binds to
`$HOSTNAME`, which Docker sets to the container id. On one network that id resolves to the
only container IP and everything works; on two it resolves to whichever interface Docker
answers with, while the published port always forwards to the *default* network address.
It was not even consistent between the two stacks — **prod bound its default network and
answered on `:3106`, dev bound `relief-net` and its published port was dead**. On the host
that is a dev environment that silently stops serving after a redeploy, with nothing in
the logs but a normal-looking startup line. Fixed with `HOSTNAME: 0.0.0.0`.

**A required compose variable cannot be scoped to a profile.** `mem_limit` began as
`${RELIEF_MEM_LIMIT:?…}` so an unmeasured cap could not be adopted silently. Compose
interpolates the whole file *before* profiles filter it, so that made the **dev** stack —
which has no renderer at all — refuse to render. A default is also the safer failure:
the dangerous outcome is an uncapped renderer, not a provisional cap. The requirement
moved into `deploy_compose_check.sh`, which asserts the prod env-file sets it explicitly.

Two smaller things worth carrying: an interpolated `mem_limit` is cast to an integer, so
it must be **bytes** — `1500m` fails with `strconv.ParseInt` where a *literal* `1500m` is
fine. And compose 2.2.1 mis-parses a `-` inside a `:?` message as the start of a `:-`
default, substituting the tail of the message as the value.

## Known Issues

- Verified with locally built images standing in for the GHCR ones. The image *references*
  were exercised verbatim, but an actual `docker pull` from GHCR on the host has not been
  done for the renderer in a deploy context — doc 37 covers that.

## Bugs

(none yet — populated by /mdd bug when issues are reported)
