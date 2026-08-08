---
id: 07-auto-deploy-cron
title: Auto-deploy script + host crontab
edition: 3dmap2
depends_on: [06-deploy-compose-envfiles]
source_files:
  - deploy/auto-deploy.sh
  - deploy/crontab.example
routes: []
models: []
test_files: []
data_flow: greenfield
last_synced: 2026-08-08
status: complete
phase: all
mdd_version: 11
tags: [cron, auto-deploy, ghcr, docker, deployment]
path: Platform/Deployment
integration_contracts: []
satisfies_contracts: []
security_read_sites: []
known_issues:
  - "(fixed 2026-08-08) This script used its own lock, `/tmp/3dmap-auto-deploy.lock`,
    instead of the host-wide `/tmp/docker-image-deploy.lock` that battlefuel's copy
    standardised on in 2026-07 and documents as mandatory for EVERY project on the box.
    All projects share one dockerd, so 3dmap2 was serialised only against itself while
    battlefuel's and funding-tender-tracker's minute-by-minute `docker image prune`
    ran straight through its pulls. That made the 1.36 GB rayshader renderer image
    unpullable: four attempts, four extraction failures on the same base layer, each
    naming a different just-written file as missing. Taking the project-local lock by
    hand did not help, which is what finally identified the cause. Now on the shared
    lock, waiting rather than skipping."
  - "(fixed 2026-08-08) The final `docker image prune -f` was unfiltered. Now
    `--filter until=24h`, as a second line of defence for anything reaching the daemon
    without the shared lock."
sister_projects: ["/Users/jwh/Code/funding-tender-tracker (script copied from here)"]
---

# 07 — Auto-deploy script + host crontab

## Purpose

The host-side auto-update mechanism: a cron job runs `deploy/auto-deploy.sh` every
minute per environment; the script pulls the latest GHCR image and `up -d`s the service
only when the image digest actually changed. Replaces Watchtower (unmaintained, stale
Docker client) with the host Docker — no client-version mismatch. Copied almost verbatim
from `funding-tender-tracker/deploy/auto-deploy.sh`.

## Architecture

```
deploy/auto-deploy.sh <env-file>
  - flock on /tmp/3dmap-auto-deploy.lock  (serializes the prod+dev ticks; a slow pull
    skips the next tick instead of racing it and corrupting the containerd store)
  - docker compose --env-file <env-file> -f deploy/compose.app.yml pull --quiet app
  - docker compose ... up -d app          (no-op unless the digest changed)
  - docker image prune -f                 (reclaim superseded layers)

deploy/crontab.example  (install with `crontab -e` on the host)
  * * * * * /opt/3dmap2/deploy/auto-deploy.sh /opt/3dmap2/deploy/.env.prod >> /var/log/3dmap2-deploy.log 2>&1
  * * * * * /opt/3dmap2/deploy/auto-deploy.sh /opt/3dmap2/deploy/.env.dev  >> /var/log/3dmap2-deploy.log 2>&1
```

## Business Rules

- One global lock (`/tmp/3dmap-auto-deploy.lock`) shared across both env invocations —
  overlapping pulls of the same registry corrupt the containerd content store.
- `pull --quiet app` + `up -d app` is a cheap no-op when nothing changed (digest check).
- The host must be `docker login ghcr.io`'d once for private image pulls.
- Absolute paths in cron (no `$PATH`/cwd assumptions); logs to `/var/log/3dmap2-deploy.log`.

## Data Flow

Greenfield.

## Dependencies

- `06-deploy-compose-envfiles` — the compose file + env-files this script drives.

## Security

- No secrets in the script or crontab — all credentials come from the gitignored host
  env-files. GHCR auth is the host's one-time `docker login` (token in the host's
  Docker config, not in this repo).

## Known Issues

- The script itself can't be end-to-end verified from a dev machine (needs the host +
  GHCR login + a real deployed stack). Logic is identical to the
  `funding-tender-tracker` script already running in production on the same host, so
  confidence is high; real verification happens during the server rollout (feature 08).

## Bugs

(none yet — populated by /mdd bug when issues are reported)
