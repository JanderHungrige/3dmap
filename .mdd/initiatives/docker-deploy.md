---
id: docker-deploy
title: 3dmap2 Dockerized Deployment
status: complete
version: 7
last_synced: 2026-08-04
mdd_version: 11
hash: c3c2655c
created: 2026-07-09
---

# 3dmap2 Dockerized Deployment

## Overview
Deploy 3dmap2 (the Next.js/deck.gl/Mapbox 3D terrain map app — the more advanced of
two "3D map" projects, see `sister_projects` note below) to the same Hetzner server
already running BattleFuel/Förderung (159.195.148.193), reusing the same GHCR image +
branch-per-environment + `auto-deploy.sh` cron + NPM pattern established there.
`main` builds/deploys the prod stack on port **3006**; `dev-deployment` builds/deploys
the dev stack on port **3005** — the exact ports originally planned for a different
project (`3dmap-server`, the Python/FastAPI backend at `/Users/jwh/Code/3DMap`), which
is now on hold. That project's work (a complete, tested FastAPI port + Docker image +
CI workflow) is preserved in its own repo (`JanderHungrige/3dmap-server`) for later —
not part of this initiative.

3dmap2 is a single Next.js process: client-side 3D rendering (deck.gl,
react-three-fiber, Mapbox GL) plus a handful of `/api/*` route handlers (Mapbox tile
fetch, OSM building data, token management, and a **placeholder** Rayshader render
route — see Known Issues). No database.

## Open Product Questions
- [ ] Real R/rayshader rendering is out of scope for this initiative (ships as the
      existing placeholder) — revisit as its own initiative once needed; it requires
      a real R runtime + `rgl`/mesa/OpenGL system libs, likely as a separate
      container (see `RAYSHADER_SETUP.md` "Option 2/3"), not bundled into this image.
- [ ] Confirm `NEXT_PUBLIC_MAPBOX_TOKEN` / `MAPBOX_SECRET_TOKEN` / `MAPBOX_USERNAME`
      values for the deployed environments (dev vs prod may want separate Mapbox
      tokens/usage limits — confirm before Wave 3).

## Waves
| Wave | File | Demo-state | Status |
|------|------|------------|--------|
| Wave 1 | waves/docker-deploy-wave-1.md | 3dmap2 runs as a standalone Next.js production build in a container locally via `docker compose up`, serves the UI on localhost, and responds on `/api/health`. | complete |
| Wave 2 | waves/docker-deploy-wave-2.md | Pushing to `main` or `dev-deployment` builds and pushes a tagged image (`:main`/`:dev`) to `ghcr.io/janderhungrige/3dmap` via GitHub Actions. | complete |
| Wave 3 | waves/docker-deploy-wave-3.md | `3dmap.jeanquestenterprise.de` (port 3006, prod) and `3dmap-dev.jeanquestenterprise.de` (port 3005, dev) are live on the Hetzner server, proxied through NPM, and auto-update on push via cron + `auto-deploy.sh`. | complete (live rollout confirmed 2026-08-04: both domains 200 on /api/health, cron auto-deploy demonstrated end to end) |

## Sister Projects
- `JanderHungrige/3dmap-server` (`/Users/jwh/Code/3DMap`) — the Python/FastAPI
  project originally planned for these same ports. Fully migrated to FastAPI,
  dockerized, and CI-wired (Waves 1–2 of its own `docker-deploy` initiative complete)
  before this pivot. Left as-is, initiative marked `on_hold` — resume later if wanted.
