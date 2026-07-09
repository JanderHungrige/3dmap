# 3dmap2 — Project Instructions

Project-level rules for 3dmap2 (the Next.js/Mapbox/deck.gl 3D map app). These
**extend** the global `~/.claude/CLAUDE.md`.

See `.mdd/initiatives/docker-deploy.md` for the dockerized-deployment plan.

---

## What 3dmap2 Is

A Next.js 14 / React 18 / TypeScript app rendering 3D terrain maps client-side via
deck.gl, react-three-fiber, and Mapbox GL. API routes fetch Mapbox Terrain-RGB tiles,
OSM building data, and (eventually) invoke R/rayshader for high-quality offline
renders. This is a **different, more advanced project than `3dmap-server`**
(`/Users/jwh/Code/3DMap`, a Python/FastAPI backend) — that project's work is preserved
but on hold; this repo (`JanderHungrige/3dmap`) is the one being deployed.

## Locked Architecture

| Concern | Decision |
|---------|----------|
| Framework | **Next.js 14 / React 18 / TypeScript** |
| 3D rendering | Client-side: deck.gl, react-three-fiber, Mapbox GL |
| Database | none |
| Deploy | Docker → same Hetzner server as BattleFuel/Förderung/3dmap-server (159.195.148.193) |
| Branch convention | `main` → prod (port **3006**), `dev-deployment` → dev (port **3005**) |
| Image registry | `ghcr.io/janderhungrige/3dmap` |

## Known Issues (pre-existing, not introduced by the deploy work)

- **Rayshader R rendering is a placeholder** (`app/api/rayshader-render/route.ts`
  returns fake SVGs — see `RAYSHADER_SETUP.md`). The route also hardcodes
  `/Users/jwh/miniconda3/envs/3dmap/bin/Rscript`, a local-machine-only path that
  cannot work on the server. Deliberately **out of scope** for the first deploy — the
  route ships as-is (still a placeholder in production) until a real R/rayshader wave
  is planned (needs its own R + rgl + mesa/OpenGL system deps, likely a separate
  container per `RAYSHADER_SETUP.md`'s "Option 2/3").

## Coding Standards (project)

- No file > 300 lines, no function > 50 lines (global rule).
- Mapbox secrets (`NEXT_PUBLIC_MAPBOX_TOKEN`, `MAPBOX_SECRET_TOKEN`,
  `MAPBOX_USERNAME`) via environment variables only — never committed
  (`.env*.local` / `.env` already gitignored).
- `next.config.js` uses `output: 'standalone'` (added for the Docker build) — do not
  remove; the production Dockerfile depends on the standalone output tracing files.

## Workflow

This project is developed with **MDD** (`.mdd/`). Current initiative:
`docker-deploy` — see `.mdd/initiatives/docker-deploy.md`.
