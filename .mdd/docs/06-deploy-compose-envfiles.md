---
id: 06-deploy-compose-envfiles
title: Deploy compose file + env templates + build-time token
edition: 3dmap2
depends_on: [02-dockerfile, 05-build-and-push-workflow]
source_files:
  - deploy/compose.app.yml
  - deploy/.env.prod.example
  - deploy/.env.dev.example
  - Dockerfile
  - .github/workflows/deploy.yml
  - .gitignore
routes: []
models: []
test_files: []
data_flow: greenfield
last_synced: 2026-07-11
status: complete
phase: all
mdd_version: 11
tags: [docker-compose, deployment, ghcr, mapbox, build-arg, nextjs]
path: Platform/Deployment
integration_contracts: []
satisfies_contracts: []
security_read_sites: []
known_issues: []
sister_projects: ["/Users/jwh/Code/funding-tender-tracker (closest deploy analog)", "/Users/jwh/Code/battlefuel (build-arg pattern)", "/Users/jwh/Code/3DMap (3dmap-server, on_hold)"]
---

# 06 — Deploy compose file + env templates + build-time token

## Purpose

The host-side compose topology for running one 3dmap2 environment from a prebuilt GHCR
image, twice (prod :3006 / dev :3005), each with its own env-file. Modeled directly on
`funding-tender-tracker`'s deploy (the closest analog: single `app` service, no DB,
GHCR + cron). Also fixes the build-time Mapbox-token problem that would otherwise leave
the deployed map blank (see Business Rules).

## Architecture

```
deploy/compose.app.yml       single `app` service, image ghcr.io/janderhungrige/3dmap:${IMAGE_TAG}
                             ports ${APP_PORT}:3000, restart: unless-stopped,
                             runtime Mapbox env for server-side API routes
deploy/.env.prod.example     IMAGE_TAG=main, APP_PORT=3006, COMPOSE_PROJECT_NAME=3dmap-prod
deploy/.env.dev.example      IMAGE_TAG=dev,  APP_PORT=3005, COMPOSE_PROJECT_NAME=3dmap-dev
```

Real `deploy/.env.prod` / `.env.dev` live only on the host (gitignored via
`deploy/.env.*` with a `!*.example` negation); the committed `.example` files are
templates with empty values.

## Business Rules — build-time vs runtime Mapbox token (the key fix)

Next.js inlines `NEXT_PUBLIC_*` into the **client bundle at build time**, so a runtime
container env var never reaches the compiled browser code. The client map components
(`components/MapCanvas.tsx:406`, `components/CityscapeMap.tsx`) read
`process.env.NEXT_PUBLIC_MAPBOX_TOKEN` directly — meaning the token must be present when
`npm run build` runs inside `docker build`, i.e. in CI.

Fix (mirrors BattleFuel's `--build-arg VITE_API_BASE`):
- `Dockerfile` builder stage: `ARG NEXT_PUBLIC_MAPBOX_TOKEN=""` +
  `ENV NEXT_PUBLIC_MAPBOX_TOKEN=$NEXT_PUBLIC_MAPBOX_TOKEN` before `npm run build`.
- `.github/workflows/deploy.yml`: `docker build --build-arg
  NEXT_PUBLIC_MAPBOX_TOKEN="${{ secrets.NEXT_PUBLIC_MAPBOX_TOKEN }}"`.
- **User action required:** add the repo secret once —
  `gh secret set NEXT_PUBLIC_MAPBOX_TOKEN` (or via the GitHub UI). Until then the
  deployed client map renders blank (server + `/api/health` still work).

The runtime `NEXT_PUBLIC_MAPBOX_TOKEN` in the env-file is still useful — the *server*
API routes (`rayshader-render`, `fetch-mapbox-buildings`, `mapbox-usage`) read it at
request time. So it appears in both places, for two different reasons.

The public token is inlined into the browser bundle by design (Mapbox public tokens
ship to browsers) — URL-restrict it in the Mapbox dashboard to the two domains.

## Data Flow

Greenfield.

## Dependencies

- `02-dockerfile` — extended here with the build-arg (cross-wave edit, documented in
  that doc's Known Issues).
- `05-build-and-push-workflow` — extended here with the `--build-arg` + secret
  (cross-wave edit, documented in that doc's Known Issues).

## Security

- No secret values committed — `.env.*` templates carry empty placeholders; real
  values live in host env-files (gitignored) and the GitHub Actions secret.
- The Mapbox *public* token is intentionally exposed in the client bundle; the
  *secret* token (`MAPBOX_SECRET_TOKEN`) is server-side only and never inlined.

## Known Issues

(none yet)

## Bugs

(none yet — populated by /mdd bug when issues are reported)
