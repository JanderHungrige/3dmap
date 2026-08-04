---
id: docker-deploy-wave-3
title: "Wave 3: Server rollout"
initiative: docker-deploy
initiative_version: 3
status: complete
depends_on: docker-deploy-wave-2
demo_state: "3dmap.jeanquestenterprise.de (port 3006, prod) and 3dmap-dev.jeanquestenterprise.de (port 3005, dev) are live on 159.195.148.193, proxied through NPM, and auto-update on push via cron + auto-deploy.sh."
created: 2026-07-09
hash: 3cd73c0b
---

# Wave 3: Server rollout

## Demo-State
`3dmap.jeanquestenterprise.de` (port 3006, prod) and
`3dmap-dev.jeanquestenterprise.de` (port 3005, dev) are live on
`159.195.148.193`, proxied through NPM, and auto-update on push via
cron + `auto-deploy.sh`.
*(This wave is not complete until this can be manually demonstrated.)*

**Verified live (2026-08-04).** Both environments answer `{"status":"ok"}` on
`/api/health` over TLS:

| Environment | URL | Port | Health |
|-------------|-----|------|--------|
| dev  | `3dmap-dev.jeanquestenterprise.de` | 3005 | `200` |
| prod | `3dmap.jeanquestenterprise.de`     | 3006 | `200` |

The cron + `auto-deploy.sh` half of the demo-state was demonstrated end to end by the
`performance-optimization` waves: a push to `dev-deployment` produced GHCR `:dev`, and
the host rolled the container on its own — the served bundle hash changed from
`page-19137100184baed0.js` to `page-8807d185eb1fae9a.js` at 07:49 UTC with no manual
step. Prod now serves that same bundle, so the `main` → `:main` → prod path is
confirmed too.

Original close-out condition (kept for the record): "the live demo-state requires the
user to run `deploy/SERVER-SETUP.md` on `159.195.148.193` — the build session can't
reach the host or the NPM UI." That rollout was done by the user and confirmed
2026-08-04.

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
