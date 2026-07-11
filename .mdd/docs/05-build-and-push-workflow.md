---
id: 05-build-and-push-workflow
title: GitHub Actions build-and-push workflow
edition: 3dmap2
depends_on: [04-dev-deployment-branch]
source_files:
  - .github/workflows/deploy.yml
routes: []
models: []
test_files: []
data_flow: greenfield
last_synced: 2026-07-11
status: complete
phase: all
mdd_version: 11
tags: [github-actions, ci, ghcr, docker, deployment]
path: Platform/Deployment
integration_contracts: []
satisfies_contracts:
  - from: 04-dev-deployment-branch
    function: "push to main/dev-deployment triggers build"
    when: "on every push to main or dev-deployment (excluding .mdd/**, deploy/**, **.md)"
    status: done
    verified_at: "run 29155141855 (main, success, 2m2s) and run 29155151120 (dev-deployment, success) on 2026-07-11"
security_read_sites: []
known_issues: []
sister_projects: ["/Users/jwh/Code/3DMap (3dmap-server, on_hold)"]
---

# 05 — GitHub Actions build-and-push workflow

## Purpose

On every push to `main` or `dev-deployment`, build the root `Dockerfile` (feature 02)
into a tagged image and push it to GHCR, so Wave 3's host-side `auto-deploy.sh` cron
has something to pull. Near-identical to `3dmap-server`'s workflow (same job
structure, different image name).

## Architecture

```
.github/workflows/deploy.yml
  trigger: push to [main, dev-deployment], paths-ignore .mdd/**, deploy/**, **.md
  steps:
    1. checkout
    2. select tag: main -> "main", dev-deployment -> "dev"
    3. docker/login-action -> ghcr.io (GITHUB_TOKEN, packages:write)
    4. docker build . -> ghcr.io/janderhungrige/3dmap:<tag> and :<sha>
    5. docker push both tags
```

## Data Model

N/A

## API Endpoints

N/A

## Business Rules

- Tag selection: `main` branch → `:main` tag, `dev-deployment` → `:dev` tag. Every
  build also gets a commit-SHA tag for traceability/rollback.
- `paths-ignore` prevents doc-only or deploy-config-only commits from triggering a
  rebuild.
- Auth uses the workflow's own `GITHUB_TOKEN` (`packages: write`), no PAT to manage.
- **Both tag paths must be verified this time** — `3dmap-server`'s equivalent
  workflow only ever had its `:main` path exercised before that initiative was
  paused; `:dev` was never confirmed. This feature's completion requires pushing to
  *both* `main` and `dev-deployment` and confirming both runs succeed.

## Data Flow

Greenfield.

## Dependencies

- `04-dev-deployment-branch` — needs both branches to exist before this can run on
  both trigger paths.

## Security

- `GITHUB_TOKEN` is GitHub-managed, repo-scoped, never printed. No other secrets
  used here — Mapbox tokens are a Wave 3 concern (host `.env` file only).

## Known Issues

- Amended in feature `06-deploy-compose-envfiles` (Wave 3): the build step gained
  `--build-arg NEXT_PUBLIC_MAPBOX_TOKEN="${{ secrets.NEXT_PUBLIC_MAPBOX_TOKEN }}"` so
  the client-side Mapbox token is inlined into the image at build time. **Requires the
  repo secret `NEXT_PUBLIC_MAPBOX_TOKEN` to be set** (`gh secret set …`) or the
  deployed map renders blank. The initial verification runs below predate this change
  (built with no token) — re-verify after the secret is added if the baked token
  matters for that run's image.

## Verification (real, not simulated)

- Pushed to `main` → run `29155141855`, `success`, 2m2s.
- Merged `main` into `dev-deployment`, pushed → run `29155151120`, `success`.
- Both tag paths (`:main` and `:dev`) confirmed working — unlike 3dmap-server's
  equivalent feature, which only ever verified `:main`.

## Bugs

(none yet — populated by /mdd bug when issues are reported)
