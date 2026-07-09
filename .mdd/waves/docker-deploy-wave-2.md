---
id: docker-deploy-wave-2
title: "Wave 2: CI image build & push"
initiative: docker-deploy
initiative_version: 2
status: planned
depends_on: docker-deploy-wave-1
demo_state: "Pushing to main or dev-deployment builds and pushes a tagged image (:main/:dev) to ghcr.io/janderhungrige/3dmap via GitHub Actions."
created: 2026-07-09
hash: 67689d9d
---

# Wave 2: CI image build & push

## Demo-State
Pushing to `main` or `dev-deployment` builds and pushes a tagged image
(`:main`/`:dev`) to `ghcr.io/janderhungrige/3dmap` via GitHub Actions.
*(This wave is not complete until this can be manually demonstrated.)*

## Features
| # | Feature | Doc | Status | Depends on |
|---|---------|-----|--------|------------|
| 1 | dev-deployment-branch | — | planned | — |
| 2 | build-and-push-workflow | — | planned | dev-deployment-branch |

### 1. dev-deployment-branch
Branch `dev-deployment` from `main` (repo already exists on GitHub as
`JanderHungrige/3dmap` with only `main`) — matches BattleFuel/3dmap-server's
two-branch convention exactly, no `develop`/`staging` branches.

### 2. build-and-push-workflow
`.github/workflows/deploy.yml`: on push to `main` or `dev-deployment`
(`paths-ignore: ['.mdd/**', 'deploy/**', '**.md']`), select tag (`main`→`main`,
`dev-deployment`→`dev`), log in to GHCR, build the root multi-stage `Dockerfile`
image as `ghcr.io/janderhungrige/3dmap:<tag>` and `:<sha>`, push both. One image, no
db/frontend split (mirrors 3dmap-server's workflow almost line-for-line).

## Open Research
(none)
