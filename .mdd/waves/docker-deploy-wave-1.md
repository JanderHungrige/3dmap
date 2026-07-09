---
id: docker-deploy-wave-1
title: "Wave 1: Dockerize the Next.js app"
initiative: docker-deploy
initiative_version: 1
status: complete
depends_on: none
demo_state: "3dmap2 runs as a standalone Next.js production build in a container locally via docker compose up, serves the UI on localhost, and responds on /api/health."
created: 2026-07-09
hash: f4a3d9b0
---

# Wave 1: Dockerize the Next.js app

## Demo-State
3dmap2 runs as a standalone Next.js production build in a container locally via
`docker compose up`, serves the UI on localhost, and responds on `/api/health`.
*(This wave is not complete until this can be manually demonstrated.)*

Verified for real (2026-07-09): `docker compose up -d --build` → `GET /api/health`
→ `{"status":"ok"}`, `GET /` → 200, clean `docker compose down`.

## Features
| # | Feature | Doc | Status | Depends on |
|---|---------|-----|--------|------------|
| 1 | standalone-build-health | .mdd/docs/01-standalone-build-health.md | complete | — |
| 2 | dockerfile | .mdd/docs/02-dockerfile.md | complete | standalone-build-health |
| 3 | local-compose | .mdd/docs/03-local-compose.md | complete | dockerfile |

### 1. standalone-build-health
Add `output: 'standalone'` to `next.config.js` (required for a lean multi-stage
Docker build — traces only the files each page actually needs into
`.next/standalone`). Add `app/api/health/route.ts` returning `{status: 'ok'}` (200) —
needed for Docker `HEALTHCHECK` and NPM's upstream health check; Next.js has no
built-in health route.

### 2. dockerfile
Multi-stage `Dockerfile` (standard Next.js production pattern):
- `deps` stage: `node:20-slim`, `npm ci` only.
- `builder` stage: copy source + `deps`' `node_modules`, `npm run build` (produces
  `.next/standalone` and `.next/static` because of feature 1).
- `runner` stage: `node:20-slim`, copy only `.next/standalone`, `.next/static`,
  `public/` from `builder` — no `node_modules`, no source, no dev deps in the final
  image. `EXPOSE 3000`, `CMD ["node", "server.js"]` (the standalone output's own
  entrypoint, not `next start`).
- `.dockerignore` excludes `node_modules/`, `.next/`, `.git/`, `.env*.local`.

### 3. local-compose
Root `docker-compose.yml` for local dev/testing: single `app` service built from the
Dockerfile, `.env` for `NEXT_PUBLIC_MAPBOX_TOKEN`/`MAPBOX_SECRET_TOKEN`/
`MAPBOX_USERNAME` (required — unlike 3dmap-server's optional Mapbox creds, this app's
core map rendering needs a Mapbox token to function at all), port `3000:3000`.

## Open Research
- Confirm `npm ci` works cleanly against the committed `package-lock.json` inside a
  clean `node:20-slim` container (no macOS-specific native deps expected from
  `package.json`, but verify empirically during the build).
- Confirm the Rayshader placeholder route (`/api/rayshader-render`) doesn't crash the
  container at build or boot time — it only touches the filesystem/spawns a process
  at request time, so it shouldn't, but verify with a real request against the
  running container (expect a clean error/fake-SVG response, not a 500 crash).
