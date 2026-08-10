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
        capped: 536870912
        last_checked: 2026-08-10
      prod:
        image: ghcr.io/janderhungrige/3dmap:main
        status: healthy
        capped: 536870912
        last_checked: 2026-08-10
status: complete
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
  - "APPLIED 2026-08-10 14:35, both environments, 8 s apart. Verified: both next-server
    scopes read memory.max=536870912 and both /api/health return ok. No image rolled —
    `up -d` without --pull reuses the local image, so this was a config-only recreate and
    the stale-since-2026-08-08 images are still stale. The apply needs sudo (jan is not in
    the docker group), so it cannot be driven from an unprivileged session."
  - "The 3dmap2 auto-deploy cron is not running — /var/log/3dmap2-deploy.log last written
    2026-08-08 00:27, while battlefuel's is appended every minute. So 3dmap2's deployed
    images are also stale since 2026-08-08. Reinstating it (SERVER-SETUP.md section 5) is
    a separate job, but until then NOTHING on this host self-applies."
  - "git pull fails as jan: 49 of the 59 fan-out dirs under /opt/3dmap2/.git/objects are
    root-owned from an earlier sudo pull. Needs `sudo chown -R jan:jan /opt/3dmap2/.git`."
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

No webhook. `deploy/auto-deploy.sh` is *designed* to run from root's cron once a minute per
environment (`deploy/crontab.example`) and calls `compose pull --quiet` then
**`compose up -d` unconditionally** — not gated on an image change, unlike battlefuel's
script. When that cron is running, a compose edit goes live on the next tick with no manual
`up` and no image rebuild.

**⚠ As of 2026-08-10 that cron is NOT running.** `/var/log/3dmap2-deploy.log` was last
written **2026-08-08 00:27:47**, while `/var/log/battlefuel-deploy-dev.log` is appended
every minute — so root's cron is alive, but its 3dmap2 entries are absent or commented.
Corroborated by the containers themselves: `3dmap-prod-app-1` has run untouched since
2026-08-07 11:51 and `3dmap-dev-app-1` since 2026-08-08 11:16. Nothing has rolled them.

Two consequences, both load-bearing:

- **Editing the compose file does not deploy anything.** The apply in Step 4 is mandatory
  and manual until the cron is reinstated. Do not assume "pulling is deploying" on this box.
- **The deployed images are stale** — 3dmap2 has not picked up a GHCR push since 2026-08-08.
  Reinstating the cron is a separate job (`deploy/SERVER-SETUP.md` section 5 has the
  installer one-liner); this runbook does not do it.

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

**Step 3 (Get the file onto the host):**
```
Action:  ssh jan@159.195.148.193 'cd /opt/3dmap2 && git pull --ff-only'
Verify:  ssh jan@159.195.148.193 'grep -q "mem_limit: 536870912" /opt/3dmap2/deploy/compose.app.yml'
```

**⚠ `git pull` fails as `jan`** — attempted 2026-08-10:
```
error: insufficient permission for adding an object to repository database .git/objects
```
`/opt/3dmap2/.git/objects` is `jan`-owned but **49 of its 59 fan-out directories are owned
by `root`**, left by an earlier `sudo git pull`. Git cannot write new objects into them.
Same family as the `scripts/r/` root-ownership gotcha doc 38 recorded. The fix needs a
password-bearing shell:
```
sudo chown -R jan:jan /opt/3dmap2/.git && cd /opt/3dmap2 && git pull --ff-only
```

*Fallback used on 2026-08-10 (no sudo available):* patch the working file directly. The
working tree **is** `jan`-writable even though `.git` is not, and this leaves the file
byte-identical to the commit, so the later `git pull` reconciles with a plain
`git checkout -- deploy/compose.app.yml`:
```
git diff 874988a 1ed0f75 -- deploy/compose.app.yml \
  | ssh jan@159.195.148.193 'cd /opt/3dmap2 && patch -p1 --forward deploy/compose.app.yml'
```
Verify by checksum, not by eye — `md5sum` on the host must equal
`git show 1ed0f75:deploy/compose.app.yml | md5sum`. Back up first
(`cp deploy/compose.app.yml /tmp/compose.app.yml.bak-before-cap`).

**Step 3b (Prerequisite: the shared network must exist):**

`compose.app.yml` declares `relief-net` as `external: true`, so `up` starts **nothing** if it
is missing — it fails with:
```
network relief-net declared as external, but could not be found
```
Hit for real on 2026-08-10: the one-time `docker network create relief-net` from
`SERVER-SETUP.md` §2b had never been run on this host. Fix (idempotent — harmless once it
exists):
```
Action:  sudo docker network create relief-net
Verify:  sudo docker network ls | grep -q relief-net
```
`docker compose config` does **not** catch this — only `up` does — so
`deploy_compose_check.sh` cannot protect against it either. Commit `874988a` makes
`auto-deploy.sh` create the network every tick so a host rebuild cannot lose it, but a host
still on an earlier commit does not have that line.

**Suspected cause of the stalled deploy:** while the network is missing, every tick fails at
`up`, containers keep running their old images, and the deploy silently stops advancing —
which matches 3dmap2 not having rolled since 2026-08-08. Verify by tailing
`/var/log/3dmap2-deploy.log` for a minute once the cron is reinstated.

**Step 4 (Apply it — dev first). THIS STEP IS MANDATORY AND NEEDS ROOT:**

Editing the compose file changes nothing on its own, and with the 3dmap2 cron down
(see Webhooks & Triggers) nothing will apply it for you. `jan` is **not in the `docker`
group** — by design, per `deploy/crontab.example` — so the apply needs `sudo`:
```
Action:  cd /opt/3dmap2 && sudo flock -w 300 /tmp/docker-image-deploy.lock \
           docker compose --env-file deploy/.env.dev -f deploy/compose.app.yml up -d
Verify:  curl -fsS http://localhost:3005/api/health   # {"status":"ok"}
```
The `flock` is mandatory for any manual docker command on this box — every project's cron
shares `/tmp/docker-image-deploy.lock`, and a pull racing another project's
`docker image prune` corrupts the containerd content store. That is what made the renderer
image unpullable on 2026-08-08.

**Do NOT wrap `auto-deploy.sh` in `flock`.** It takes that same lock itself
(`exec 9>>"$LOCK"; flock -w 90 9`). An outer `flock` holds one open file description and the
script then opens a second on the same file — locks are per open-file-description, not per
process, so it blocks against itself, waits the full 90 s and exits with
`lock busy — skipping this tick`. Wrap bare `docker` commands only; call `auto-deploy.sh`
plainly and let it self-lock.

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
Action:  cd /opt/3dmap2 && sudo flock -w 300 /tmp/docker-image-deploy.lock \
           docker compose --env-file deploy/.env.prod -f deploy/compose.app.yml up -d
Verify:  curl -fsS http://localhost:3006/api/health && \
           grep -h . /sys/fs/cgroup/system.slice/docker-*.scope/memory.max | grep -c 536870912   # expect 2
```
Note on sequencing: **while the 3dmap2 cron is down, dev-first is a real gate** — prod stays
uncapped until you run this step by hand. Once the cron is reinstated it stops being one,
because both environments read the same compose file and each tick runs `up -d`
unconditionally; prod would then follow dev within ~60 s no matter what. Re-read this note
before running the runbook after the cron is restored.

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
