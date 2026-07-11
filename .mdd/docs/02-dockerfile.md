---
id: 02-dockerfile
title: Multi-stage production Dockerfile
edition: 3dmap2
depends_on: [01-standalone-build-health]
source_files:
  - Dockerfile
  - .dockerignore
  - public/.gitkeep
routes: []
models: []
test_files: []
data_flow: greenfield
last_synced: 2026-07-09
status: complete
phase: all
mdd_version: 11
tags: [docker, deployment, nextjs, standalone]
path: Platform/Deployment
integration_contracts: []
satisfies_contracts: []
security_read_sites: []
known_issues: []
sister_projects: ["/Users/jwh/Code/3DMap (3dmap-server, on_hold)"]
---

# 02 — Multi-stage production Dockerfile

## Purpose

Package the Next.js standalone build (feature 01) as a container image, following
the standard Next.js production Docker pattern: three stages (`deps`, `builder`,
`runner`) so the final image ships only `.next/standalone` + `.next/static` +
`public/` — no `node_modules`, no source tree, no dev dependencies.

## Architecture

```
Dockerfile (3 stages, node:20-slim base)
  deps:    npm ci only (cached layer, invalidated only by package*.json changes)
  builder: copy source + deps' node_modules, npm run build
  runner:  copy only .next/standalone, .next/static, public/ from builder
           EXPOSE 3000, CMD ["node", "server.js"]
```

Critically: `.env*.local` is excluded from the Docker build context via
`.dockerignore` — Next.js's standalone output copies `.env.local` into
`.next/standalone/` automatically if it's present in the build context (verified
locally), which would bake real Mapbox tokens into the image layer. Runtime secrets
are supplied via `docker run -e` / compose `environment:` instead (Wave 3).

## Data Model

N/A

## API Endpoints

N/A — packaging only.

## Business Rules

- `node:20-slim` base (matches the locally-verified Node 22... note: verified build
  locally on Node 22.11.0, but the Dockerfile pins `node:20-slim` since that's
  Next.js 14's actively-supported LTS baseline and keeps the image on a stable,
  well-tested version — not the exact same as the dev machine, but within the
  officially supported range. If a build issue surfaces from this gap, bump to
  `node:22-slim` and re-verify.)
- `EXPOSE 3000` (Next.js standalone's default `server.js` port; Wave 3's
  `compose.app.yml` maps this to `APP_PORT` per environment — 3005 dev / 3006 prod).
- `.dockerignore` excludes `node_modules/`, `.next/`, `.git/`, `.env*.local`,
  `Rplots.pdf`, `rayshader_log.txt`.
- No R/rayshader system deps installed — the render route ships as its existing
  placeholder (initiative Known Issues; deliberately out of scope).

## Data Flow

Greenfield — no existing Dockerfile to migrate from.

## Dependencies

- `01-standalone-build-health` — the standalone output and health route this image
  packages.

## Security

- `.env*.local` explicitly excluded from the build context (see Architecture) — the
  concrete mechanism preventing secret leakage into image layers.
- No new input surface — packaging only.

## Known Issues

- The project had no `public/` directory; created an empty one (with `.gitkeep`) so
  the runner stage's `COPY --from=builder /app/public ./public` doesn't fail (Docker
  `COPY` errors if the source path doesn't exist — no built-in "copy if present").
- Amended in feature `06-deploy-compose-envfiles` (Wave 3): the builder stage gained
  `ARG NEXT_PUBLIC_MAPBOX_TOKEN` + `ENV` before `npm run build`, so the client-side
  Mapbox token is inlined at build time. See doc 06 for the full reasoning.

## Verification (real, not simulated)

- `docker build -t 3dmap2-app:test .` — succeeds, 244MB final image.
- `docker run -p 5080:3000 3dmap2-app:test` — starts in 28ms, `GET /api/health` →
  `{"status":"ok"}`, `GET /` → 200.
- `docker exec ... find / -iname "*.env*"` — confirmed no `.env*` files present in
  the running container (verifies the `.dockerignore` secret-exclusion actually
  works, not just that it's configured).

## Bugs

(none yet — populated by /mdd bug when issues are reported)
