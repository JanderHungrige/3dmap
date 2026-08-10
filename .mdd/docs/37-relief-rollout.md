---
id: 37-relief-rollout
title: Relief rollout — the renderer rides the cron that already works
edition: 3dmap2
initiative: rayshader-relief
wave: rayshader-relief-wave-4
wave_status: complete
depends_on: [35-relief-deploy-stack, 07-auto-deploy-cron]
relates: [07-auto-deploy-cron, 35-relief-deploy-stack, 05-build-and-push-workflow]
source_files:
  - deploy/auto-deploy.sh
  - deploy/SERVER-SETUP.md
  - deploy/crontab.example
routes: []
models: []
test_files:
  - scripts/r/tests/deploy_compose_check.sh
data_flow: reads-existing
last_synced: 2026-08-09
status: complete
phase: all
mdd_version: 11
tags: [deployment, cron, docker-compose, profiles, ghcr, rollout]
path: Deploy/Relief
integration_contracts: []
satisfies_contracts: []
security_read_sites: []
known_issues:
  - "THE CRON MAY NOT BE RUNNING AT ALL (found 2026-08-10 by the OOM investigation, and
    corroborated here). /var/log/3dmap2-deploy.log has no entry after 2026-08-08 00:27,
    yet CI published a new :dev image at 2026-08-08 09:14 UTC after the wave-1 merge —
    a real change that should have produced a visible `Container ... Recreated` line.
    This feature EXTENDS the cron; it assumed the cron works. If it does not, wave 4's
    unattended-rollout demo-state is unmet regardless of anything in this doc. Confirm on
    the host with `sudo crontab -l | grep 3dmap` before closing the wave."
  - "Not exercised end to end against GHCR: a full local run of auto-deploy.sh needs the
    real registry, so only the service selection (doc 35, with real containers) and the
    script's structure are verified. Watch /var/log/3dmap2-deploy.log for the first ticks
    after rollout — the renderer image is the one that hit pull corruption on 2026-08-08."

sister_projects: []
---

# 37 — Relief rollout

## Purpose

`auto-deploy.sh` pulls and rolls exactly one service: `app`. With doc 35 adding a
`renderer`, that means a new app image would roll against whatever renderer happened to be
running — or none. This feature makes the renderer ride the same cron, and brings
`SERVER-SETUP.md` back in line with what the host actually runs.

## Architecture

The change is deliberately tiny: drop the explicit service name.

```diff
- "${COMPOSE[@]}" pull --quiet app
- "${COMPOSE[@]}" up -d app
+ "${COMPOSE[@]}" pull --quiet
+ "${COMPOSE[@]}" up -d
```

That is not laziness, it is what makes the profile do the work. `docker compose` acts on
the services the **active profiles** select, so the same two lines mean:

- **dev** (`COMPOSE_PROFILES` unset) → `app` only, exactly as before.
- **prod** (`COMPOSE_PROFILES=renderer`) → `app` **and** `renderer`.

One script, one crontab, one lock. Naming services explicitly would mean the script has to
know which environment has a renderer — a second place for the prod/dev distinction to
live, and a second place for it to go stale.

## Business Rules

- **Everything stays inside the existing host-wide lock.** `/tmp/docker-image-deploy.lock`
  is shared with BattleFuel and funding-tender-tracker because they share one dockerd:
  a pull racing another project's `docker image prune` corrupts the content store. That is
  not hypothetical — it is exactly what made **this** renderer image unpullable on
  2026-08-08 (four attempts, four extraction failures, each naming a different
  just-written file). The renderer is the largest image on the box, so it is the most
  exposed to that race and the least safe thing to move outside the lock.
- **No second cron.** A separate schedule for the renderer would be a second thing that
  can be quietly dead while everything looks fine. The image changes rarely, so the extra
  pull is a cheap registry round-trip on almost every tick, and the dev invocation skips
  it entirely via the profile.
- **`pull` must not fail the tick when only one image moved.** `pull --quiet` across two
  services is still one command; a genuine registry failure should surface, and
  `set -euo pipefail` already ensures it does.
- **The crontab does not change.** Same two entries, same cadence. Extending a proven
  mechanism beats adding one.

## Data Flow

No application data. Image digests: GHCR → host docker → running containers.

## Dependencies

- **35-relief-deploy-stack** — the `renderer` service and its profile.
- **07-auto-deploy-cron** — the script, the shared lock, and the cron entries.

## Security

Unchanged. The host is already logged in to GHCR for private pulls; the renderer image
carries no credentials.

## Documentation debt cleared

`deploy/SERVER-SETUP.md` still described the **pre-rollout** cron setup — a user-level
`crontab -e` with no offset — while `README.md` carries the corrected version that is
actually installed: **root's** crontab (the deploy user is not in the `docker` group) with
a `sleep 45` offset so 3dmap2's pulls do not collide with the sibling projects' ticks at
`:00` and `:30`. Recorded as debt in `CLAUDE.md` since the deploy work; fixed here,
because this feature is the one that touches rollout.

## Verification (2026-08-09)

`deploy_compose_check.sh`: **14/14**, three of them new — the script names no service, it
still takes `/tmp/docker-image-deploy.lock`, and it parses.

The behaviour that matters — *which* services a profile-less `pull`/`up -d` acts on — was
proven in doc 35's verification, where the same compose invocation produced `app` for the
dev env-file and `app renderer` for prod, and both stacks then ran.

## Known Issues

- **Not exercised end to end against GHCR.** A full local run of `auto-deploy.sh` is not
  possible: `pull` needs the real registry, and the locally built images exist in no
  registry, so `set -euo pipefail` correctly aborts the script. What is verified is the
  service *selection* (doc 35, with real containers) and the script's structure. The
  remaining unknown is a genuine `docker pull` of the renderer image in a deploy context
  on the host — which is also where the 2026-08-08 corruption incident happened, so it is
  worth watching `/var/log/3dmap2-deploy.log` for the first few ticks after rollout.

## Bugs

(none yet — populated by /mdd bug when issues are reported)
