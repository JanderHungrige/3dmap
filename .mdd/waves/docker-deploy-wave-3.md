---
id: docker-deploy-wave-3
title: "Wave 3: Server rollout"
initiative: docker-deploy
initiative_version: 3
status: in_progress
depends_on: docker-deploy-wave-2
demo_state: "3dmap.jeanquestenterprise.de (port 3006, prod) and 3dmap-dev.jeanquestenterprise.de (port 3005, dev) are live on 159.195.148.193, proxied through NPM, and auto-update on push via cron + auto-deploy.sh."
created: 2026-07-09
hash: a61d90d7
---

# Wave 3: Server rollout

## Demo-State
`3dmap.jeanquestenterprise.de` (port 3006, prod) and
`3dmap-dev.jeanquestenterprise.de` (port 3005, dev) are live on
`159.195.148.193`, proxied through NPM, and auto-update on push via
cron + `auto-deploy.sh`.
*(This wave is not complete until this can be manually demonstrated.)*

**Code-complete (2026-07-11), awaiting live rollout.** All repo-side artifacts are
written and locally verified: the `deploy/compose.app.yml` stack ran locally on
:3005 with a health check passing, the build-arg Mapbox-token inlining was confirmed
in the built client bundle, and `auto-deploy.sh` parses. The live demo-state (both
domains serving on the host, auto-updating via cron) requires the user to run
`deploy/SERVER-SETUP.md` on `159.195.148.193` — the build session can't reach the host
or the NPM UI. Do not mark this wave `complete` until that live rollout is confirmed.

## Features
| # | Feature | Doc | Status | Depends on |
|---|---------|-----|--------|------------|
| 1 | deploy-compose-envfiles | .mdd/docs/06-deploy-compose-envfiles.md | complete (code) | — |
| 2 | auto-deploy-cron | .mdd/docs/07-auto-deploy-cron.md | complete (code) | deploy-compose-envfiles |
| 3 | npm-proxy-hosts | .mdd/docs/08-npm-proxy-hosts.md | complete (code) | auto-deploy-cron |

### 1. deploy-compose-envfiles
`deploy/compose.app.yml`: single `app` service pulling
`ghcr.io/janderhungrige/3dmap:${IMAGE_TAG}`, `restart: unless-stopped`,
`ports: ["${APP_PORT}:3000"]`, env vars for `NEXT_PUBLIC_MAPBOX_TOKEN`/
`MAPBOX_SECRET_TOKEN`/`MAPBOX_USERNAME` (required, `:?set in env-file`, not
optional like 3dmap-server's Mapbox creds). Used twice on `159.195.148.193`, once
per env, each with its own `--env-file`:
```
docker compose --env-file deploy/.env.prod -f deploy/compose.app.yml up -d   # :3006
docker compose --env-file deploy/.env.dev  -f deploy/compose.app.yml up -d   # :3005
```
`deploy/.env.prod.example` / `deploy/.env.dev.example`: `IMAGE_TAG` (`main`/`dev`),
`APP_PORT` (`3006`/`3005`), `COMPOSE_PROJECT_NAME` (`3dmap-prod`/`3dmap-dev`),
Mapbox creds. Real `.env.dev`/`.env.prod` live only on the server, never committed.

### 2. auto-deploy-cron
`deploy/auto-deploy.sh`: same pattern as BattleFuel/3dmap-server's script — pulls the
`app` image for the given env-file, `up -d` only if the image digest changed,
per-UID flock to serialize prod/dev ticks, timestamped logs. `deploy/crontab.example`:
two lines, one per env-file.

### 3. npm-proxy-hosts
Server-side config (documented for you to apply in the NPM UI):
- Proxy Host 1: `3dmap.jeanquestenterprise.de` → `159.195.148.193:3006`, http, TLS.
- Proxy Host 2: `3dmap-dev.jeanquestenterprise.de` → `159.195.148.193:3005`, http, TLS.
- No WebSocket support needed (no WS traffic in this app).
- These are the exact domains/ports originally reserved for `3dmap-server` — since
  that deploy never reached Wave 3, there's no conflict reusing them here.

## Open Research
- Confirm `159.195.148.193` has spare capacity for another app stack alongside
  BattleFuel + Förderung (+ the not-yet-deployed 3dmap-server, if resumed later on
  different ports).
