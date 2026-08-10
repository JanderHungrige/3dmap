---
id: container-mem-limits
title: Cap the 3dmap2 app containers so a runaway request cannot OOM the whole box
type: ops
platform: manual
environments: [dev, prod]
deployment_strategy:
  order: sequential
  gate: health_check
  on_gate_failure: stop
  rollback_on_failure: false
regions:
  - slug: dev
    host: 159.195.148.193
    platform: docker-compose
    deploy_order: 1
    role: canary
  - slug: prod
    host: 159.195.148.193
    platform: docker-compose
    deploy_order: 2
    role: primary
services:
  - slug: app
    image: ghcr.io/janderhungrige/3dmap:${IMAGE_TAG}
    port: 3005/3006
    health_check: curl -fsS http://localhost:3005/api/health
    regions:
      dev:
        image: ghcr.io/janderhungrige/3dmap:dev
        status: healthy
        last_checked: 2026-08-10
      prod:
        image: ghcr.io/janderhungrige/3dmap:main
        status: healthy
        last_checked: 2026-08-10
status: draft
last_synced: 2026-08-10
mdd_version: 11
tags: [oom, mem-limit, cgroups, docker-compose, netcup, capacity, dev, prod]
known_issues:
  - "This caps the blast radius; it does not fix the leak. The unbounded tile fan-out in
    app/api/fetch-mapbox-buildings/route.ts is still there — after this lands, a runaway
    request kills the 3dmap container instead of a neighbouring project's. Track the
    route fix separately."
  - "The host checkout is on feat/rayshader-relief-wave-4, not main. Until that branch
    merges, the cap has to be carried onto it (Step 2, Path A) or the host will never
    see it. Re-read Step 2 before running this on a later date — the answer changes once
    wave 4 merges."
---

# Cap the 3dmap2 app containers (`mem_limit`)

## Overview

The Netcup box `159.195.148.193` has 4 GB of RAM and **no swap**, and runs 12 containers
across three projects (3dmap2, battlefuel, funding-tender-tracker). It has taken two global
OOM kills — 2026-08-04 10:04 and 2026-08-07 22:43 — each killing a `next-server` process at
~2.6 GB RSS. Both were `constraint=CONSTRAINT_NONE`: **no container on the box has a memory
limit**, so the kernel reclaimed box-wide and picked an arbitrary victim. A 3dmap2 allocation
can therefore kill a battlefuel container, and did.

This runbook adds `mem_limit: 536870912` (512 MiB) to the 3dmap2 `app` service so a runaway
request dies inside its own cgroup. It is a blast-radius cap, **not** a fix for the
underlying leak.

Measured 2026-08-10 from `/sys/fs/cgroup` (`docker` and `dmesg` need root on this box;
cgroupfs does not):

| container | current | peak | window |
|---|---|---|---|
| `3dmap-prod-app-1` | 67 MB | 129 MB | 3 days |
| **`3dmap-dev-app-1`** | 219 MB | **1.12 GiB** | 2 days |
| every other container | 5–436 MB | within ~2x of current | — |

512 MiB is ~4x prod's three-day peak and ~8x the ~64 MiB cold baseline, so normal use never
approaches it. Both environments together cap at 1 GB against ~2 GB `MemAvailable`.

## Services & Ports

| service | image | port | health endpoint |
|---|---|---|---|
| `app` (dev) | `ghcr.io/janderhungrige/3dmap:dev` | 3005 | `http://localhost:3005/api/health` → `{"status":"ok"}` |
| `app` (prod) | `ghcr.io/janderhungrige/3dmap:main` | 3006 | `http://localhost:3006/api/health` → `{"status":"ok"}` |

Both are fronted by Nginx Proxy Manager, which terminates TLS and points each domain at
`host:APP_PORT`.

## Environment Targets

Both environments live on the **same host**, from the **same compose file**, distinguished
only by `--env-file` (`COMPOSE_PROJECT_NAME` + `APP_PORT`). Dev is the canary here purely
because it is the environment that has actually ballooned — if 512 MiB is too tight for
real use, dev is where that shows up first and cheapest.

`mem_limit` is written as a **literal in bytes**. An interpolated `mem_limit` is cast to an
integer, so `${VAR:-512m}` fails with `strconv.ParseInt`; only a literal accepts `512m`. A
literal in bytes is unambiguous under either rule, and keeps the cap out of the env-files
where it could drift between environments unnoticed.

## Webhooks & Triggers

No webhook. `deploy/auto-deploy.sh` runs from root's cron once a minute per environment
(`deploy/crontab.example`) and calls `compose pull --quiet` then **`compose up -d`
unconditionally** — not gated on an image change, unlike battlefuel's script.

**This is what makes the rollout cheap:** once the compose file on the host contains
`mem_limit`, the next cron tick recreates the container with the cap. No manual `up` is
needed, and no image rebuild — the change is deploy config, not application code.

It also means the change is **live within ~60 seconds of `git pull` on the host**. There is
no separate "deploy" moment to schedule; pulling *is* deploying. Recreating a container is a
few seconds of downtime per environment.

## Credentials & API Keys

| credential | env var | where stored |
|---|---|---|
| GHCR pull token | — (docker login) | host docker credential store, `docker login ghcr.io` |
| Mapbox server token | `MAPBOX_SECRET_TOKEN` | `deploy/.env.dev` / `deploy/.env.prod` on host (never committed) |
| Mapbox public token | `NEXT_PUBLIC_MAPBOX_TOKEN` | build-time GitHub secret + host env-files |

This runbook needs **none of them** — it changes only a resource limit. They are listed
because `compose up -d` reads the env-files and will fail loudly if one has gone missing.

## MCP Servers

(none)

## Deployment Procedure

**Step 0 (Confirm the host is still where this runbook thinks it is):**
```
Action:  ssh jan@159.195.148.193 'cd /opt/3dmap2 && git branch --show-current && git log --oneline -1'
Verify:  branch is feat/rayshader-relief-wave-4 (as of 2026-08-10) — if it has changed, re-read Step 2
```

**Step 1 (Merge the cap to main):**
```
Action:  git checkout main && git merge --no-ff fix/container-mem-limits && git push origin main
Verify:  git -C . show main:deploy/compose.app.yml | grep -q 'mem_limit: 536870912'
```

**Step 2 (Get the cap onto the branch the host actually runs) — READ BEFORE RUNNING:**

The host checkout is on `feat/rayshader-relief-wave-4`, whose `deploy/compose.app.yml` is
105 lines; `main`'s is 26. The wave-4 version carries `HOSTNAME: 0.0.0.0`, the `relief-net`
networks block, and the profiled `renderer` service. **Do not `git checkout main` on the
host to pick up this cap** — that would drop `HOSTNAME: 0.0.0.0`, and with the app on two
networks Next.js standalone would bind whichever interface Docker answers with, leaving the
published port dead (the failure wave 4 documents in the compose comments).

*Path A — wave 4 still open (the situation on 2026-08-10):* carry the cap onto the branch
the host runs.
```
Action:  git checkout feat/rayshader-relief-wave-4 && git cherry-pick fix/container-mem-limits && git push
Verify:  git show feat/rayshader-relief-wave-4:deploy/compose.app.yml | grep -c 'mem_limit'   # expect 2 (app + renderer)
```

*Path B — wave 4 already merged to main:* skip the cherry-pick and switch the host over.
```
Action:  ssh jan@159.195.148.193 'cd /opt/3dmap2 && git checkout main'
Verify:  ssh jan@159.195.148.193 'cd /opt/3dmap2 && grep -q "HOSTNAME: 0.0.0.0" deploy/compose.app.yml && grep -q "mem_limit: 536870912" deploy/compose.app.yml'
```

**Step 3 (Pull on the host):**
```
Action:  ssh jan@159.195.148.193 'cd /opt/3dmap2 && git pull --ff-only'
Verify:  ssh jan@159.195.148.193 'grep -q "mem_limit: 536870912" /opt/3dmap2/deploy/compose.app.yml'
```

**Step 4 (Let the cron apply it — dev first):**

Wait up to 90 s for the next tick, or force it. Dev is the canary: apply and gate before
prod gets the same treatment.
```
Action:  ssh jan@159.195.148.193 'cd /opt/3dmap2 && flock -w 300 /tmp/docker-image-deploy.lock deploy/auto-deploy.sh deploy/.env.dev'
Verify:  curl -fsS http://localhost:3005/api/health   # {"status":"ok"}
```
The `flock` is mandatory for any manual docker command on this box — every project's cron
shares `/tmp/docker-image-deploy.lock`, and a pull racing another project's
`docker image prune` corrupts the containerd content store. That is what made the renderer
image unpullable on 2026-08-08.

**Step 5 (Gate: confirm the cap is actually on the cgroup, dev):**

Do not trust the compose file — confirm the kernel took it. This works without root:
```
Action:  ssh jan@159.195.148.193 'grep -h . /sys/fs/cgroup/system.slice/docker-*.scope/memory.max | sort | uniq -c'
Verify:  at least one scope reports 536870912 (was "max" for all 12 before this change)
```
With root, the clearer form:
```
Action:  ssh jan@159.195.148.193 'sudo docker inspect -f "{{.Name}} {{.HostConfig.Memory}}" $(sudo docker ps -q)'
Verify:  3dmap-dev-app-1 shows 536870912
```

**Step 6 (Prod, after the dev gate passes):**
```
Action:  ssh jan@159.195.148.193 'cd /opt/3dmap2 && flock -w 300 /tmp/docker-image-deploy.lock deploy/auto-deploy.sh deploy/.env.prod'
Verify:  curl -fsS http://localhost:3006/api/health && ssh … 'grep -c 536870912 /sys/fs/cgroup/system.slice/docker-*/memory.max'   # expect 2 scopes
```

**Step 7 (Watch for a cgroup-local kill instead of a global one):**

The point of the cap is that the next balloon shows up *here* rather than in `dmesg` as a
dead neighbour. Check after a day of real use:
```
Action:  ssh jan@159.195.148.193 'for d in /sys/fs/cgroup/system.slice/docker-*.scope; do printf "%.12s %s %s\n" "$(basename $d)" "$(cat $d/memory.peak)" "$(grep oom_kill $d/memory.events)"; done'
Verify:  3dmap scopes show peak <= 536870912; oom_kill > 0 means the cap fired and the
         route fix is now urgent (and 512 MiB may be too tight for real use — see Rollback)
```

## Rollback Plan

The cap is one line and takes effect on container recreate, so rollback is fast and total.

**If a legitimate request is being killed** (`oom_kill` climbing in `memory.events` while
users report failed building loads), the cap is too tight rather than wrong. Raise it before
removing it:

1. Edit `deploy/compose.app.yml` on the host: `mem_limit: 536870912` → `805306368` (768 MiB).
   ```
   ssh jan@159.195.148.193 'cd /opt/3dmap2 && sed -i "s/mem_limit: 536870912/mem_limit: 805306368/" deploy/compose.app.yml'
   ```
2. Apply: `flock -w 300 /tmp/docker-image-deploy.lock deploy/auto-deploy.sh deploy/.env.dev` (then `.env.prod`).
3. Verify: `curl -fsS http://localhost:3005/api/health` and re-check `memory.max`.

**To remove the cap entirely** (returns the box to its pre-2026-08-10 exposure — a runaway
request can again kill a battlefuel or funding-tender-tracker container):

1. On the host, delete the `mem_limit:` line from `deploy/compose.app.yml`.
2. `flock -w 300 /tmp/docker-image-deploy.lock deploy/auto-deploy.sh deploy/.env.dev`, then `.env.prod`.
3. Verify `memory.max` reads `max` again for both 3dmap scopes.
4. Revert in git so the next `git pull` does not silently reinstate it:
   `git revert` the commit that added `mem_limit: 536870912` — on both `main` and the branch the host tracks.

**Note on step 4:** a host-side edit is overwritten by the next `git pull`, not by the cron
(`auto-deploy.sh` never pulls git). An emergency host edit therefore holds until someone
pulls — long enough to stabilise, not long enough to forget. Always follow it with the git
revert.
