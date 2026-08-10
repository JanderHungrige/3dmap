# 3dmap2 — Project Instructions

Project-level rules for 3dmap2 (the Next.js/Mapbox/deck.gl 3D map app). These
**extend** the global `~/.claude/CLAUDE.md`.

Read `.mdd/.startup.md` first — it carries the current state, the next action, and the
verification gotchas that have cost time repeatedly.

---

## What 3dmap2 Is

A Next.js 14 / React 18 / TypeScript app rendering 3D terrain maps client-side via
deck.gl, react-three-fiber, and Mapbox GL. API routes fetch Mapbox Terrain-RGB tiles,
OSM building data, and proxy to an R/rayshader sidecar container that renders shaded
relief, which the app paints as a texture on the terrain mesh. This is a **different, more advanced project than `3dmap-server`**
(`/Users/jwh/Code/3DMap`, a Python/FastAPI backend) — that project's work is preserved
but on hold; this repo (`JanderHungrige/3dmap`) is the one being deployed.

## Locked Architecture

| Concern | Decision |
|---------|----------|
| Framework | **Next.js 14 / React 18 / TypeScript** |
| 3D rendering | Client-side: deck.gl, react-three-fiber, Mapbox GL |
| Database | none |
| Deploy | Docker → **Netcup VPS**, Nuremberg (159.195.148.193, 2 vCore / 4 GB / 128 GB NVMe), shared with BattleFuel/Förderung/3dmap-server |
| Branch convention | `main` → prod (port **3006**), `dev-deployment` → dev (port **3005**) |
| Image registry | `ghcr.io/janderhungrige/3dmap` (app), `ghcr.io/janderhungrige/3dmap-renderer` (rayshader sidecar) |

**The host is small and shared.** 4 GB total across four-plus stacks is the binding
constraint on this project, not a rounding detail — it is why the renderer measures its
own cgroup limit instead of guessing, and why an unrelated process was OOM-killed here on
2026-08-04. Anything that allocates on the server must say what its ceiling is.

## Known Issues (pre-existing, not introduced by the deploy work)

- ~~**`app/api/rayshader-render/route.ts` is dead code.**~~ **Resolved 2026-08-09** (doc
  36). The route, `scripts/render_map.R` and the 2D poster UI are deleted. Relief is now
  rendered by the sidecar container (`Dockerfile.renderer`, `scripts/r/`) and painted as a
  texture on the terrain mesh — pick **"Rayshader Relief"** in the Texture dropdown. The
  old `RAYSHADER_SETUP.md` was retired with it; deployment lives in
  `deploy/SERVER-SETUP.md` and the design in `.mdd/docs/23`, `27`, `33` and `35`.
- **`deploy/SERVER-SETUP.md` still shows the pre-rollout `crontab -e` instructions.**
  `README.md` has the corrected version (root's crontab, `sleep 45` offset).

## Coding Standards (project)

- No file > 300 lines, no function > 50 lines (global rule).
- Mapbox secrets (`NEXT_PUBLIC_MAPBOX_TOKEN`, `MAPBOX_SECRET_TOKEN`,
  `MAPBOX_USERNAME`) via environment variables only — never committed
  (`.env*.local` / `.env` already gitignored).
- `next.config.js` uses `output: 'standalone'` (added for the Docker build) — do not
  remove; the production Dockerfile depends on the standalone output tracing files.

## Workflow

This project is developed with **MDD** (`.mdd/`), initiative by initiative, wave by wave.
`docker-deploy` and `performance-optimization` are closed; `display-and-export` and
`rayshader-relief` are active. `.mdd/.startup.md` is the live index — trust it over this
file for status.

Two rules this project has paid for:

- **Never trust a timing measured on Apple Silicon for an amd64-only image.** The
  renderer runs under QEMU locally and measured **7.7× slower** than the host. Check
  correctness locally; measure speed on the box.
- **Every `auto-deploy.sh` on this host must take the shared lock**
  `/tmp/docker-image-deploy.lock`, not a project-local one. A neighbouring project's
  unfiltered `docker image prune` will otherwise corrupt this project's in-flight pulls,
  and it presents as disk or network failure.
