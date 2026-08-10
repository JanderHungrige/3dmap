#!/usr/bin/env bash
# Poll GHCR and roll out the newest image for one environment. Run from cron
# (see deploy/crontab.example):
#   deploy/auto-deploy.sh deploy/.env.prod   # prod (:3006)
#   deploy/auto-deploy.sh deploy/.env.dev    # dev  (:3005)
#
# The host must be logged in to GHCR once (docker login ghcr.io) for private pulls.
# Uses the HOST docker (no Watchtower) so there's never a client-version mismatch.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

ENV_FILE="${1:?usage: auto-deploy.sh <env-file> (e.g. deploy/.env.prod)}"
[ -f "$ENV_FILE" ] || { echo "✖ no such env-file: $ENV_FILE" >&2; exit 1; }

# Host-wide lock shared by EVERY auto-deploy run on this box — both 3dmap2 environments
# AND the sibling projects (battlefuel, funding-tender-tracker, …). They all share ONE
# dockerd/containerd, so a pull in one project racing a `docker image prune` in another
# corrupts the content store. Every project's script must point at this exact path.
#
# This file used to use its own `/tmp/3dmap-auto-deploy.lock`, which serialised 3dmap2
# against itself and nothing else — so battlefuel's and funding-tender-tracker's
# minute-by-minute prunes ran straight through a 3dmap2 pull. That is what made the
# rayshader renderer image unpullable on 2026-08-08: four attempts, four extraction
# failures on the same base layer, each naming a different just-written file as missing
# (`link .../zipinfo`, `mkdir .../rocker_scripts`, `lchown .../libLLVM.so.19.1`,
# `lchown .../liblapack.a`). Taking the project-local lock by hand did not help, for
# exactly this reason. battlefuel had already learned this in 2026-07 and standardised
# on the shared path; 3dmap2 simply never joined.
#
# WAIT for the lock rather than skip: `flock -n` starves a contended environment for many
# ticks, so a stale image never rolls. Waiting queues the tick instead.
#
# A manual pull needs the same protection:
#   flock -w 300 /tmp/docker-image-deploy.lock docker pull <image>
LOCK="/tmp/docker-image-deploy.lock"
LOCK_WAIT_S=90
if ! exec 9>>"$LOCK" 2>/dev/null; then
  echo "auto-deploy: cannot open lock file $LOCK — check permissions" >&2
  exit 1
fi
if ! flock -w "$LOCK_WAIT_S" 9; then
  echo "auto-deploy: lock busy for ${LOCK_WAIT_S}s — skipping this tick"
  exit 0
fi

COMPOSE=(docker compose --env-file "$ENV_FILE" -f deploy/compose.app.yml)

# The shared network the renderer and BOTH apps sit on (doc 35). Idempotent: it errors
# harmlessly once it exists, which is every tick after the first.
#
# compose declares it `external: true` so it can never invent a *project-scoped*
# substitute — that would give dev its own `renderer` DNS namespace and quietly break the
# one-renderer-for-both-environments design. External means "someone else creates it";
# this is that someone. Creating it here rather than only in SERVER-SETUP.md means a host
# rebuild cannot lose it: without this line a missing network fails every cron tick with
# `network relief-net declared as external, but could not be found`, containers keep
# running on their old images, and the deploy silently stops advancing.
#
# Note `docker compose config` does NOT catch a missing external network — only `up`
# does — so deploy_compose_check.sh cannot protect against this. Hence belt and braces.
docker network create relief-net >/dev/null 2>&1 || true

# Pull and roll every service the ACTIVE PROFILES select; `up -d` recreates a service
# only if its digest actually changed, so this is a cheap no-op when there's nothing new.
#
# No service name on purpose. compose acts on the services the active profiles select,
# which is what makes one script serve both environments:
#   dev  (COMPOSE_PROFILES unset)      -> app
#   prod (COMPOSE_PROFILES=renderer)   -> app + renderer   (doc 35)
# Naming services explicitly would put the prod/dev distinction in a second place, and
# give it a second place to go stale.
#
# The renderer is the largest image on the box and therefore the most exposed to the
# pull-vs-prune race the lock above exists for — it is the last thing that should run
# outside it. See the 2026-08-08 incident described there; that was this very image.
"${COMPOSE[@]}" pull --quiet
"${COMPOSE[@]}" up -d

# Reclaim space from superseded image layers — belt and braces alongside the shared lock.
#
# `docker image prune -f` deletes dangling layers across the WHOLE host, and a layer being
# extracted right now is not yet referenced by any tag, so it is exactly the sort of thing
# that must never run beside someone else's pull. The shared lock above is the real
# protection; `until=24h` is a second line of defence for anything that reaches this
# daemon without holding it — a manual `docker pull` in another shell, say.
#
# Both were needed to explain 2026-08-08: the filter alone did not fix the failing pull,
# because the interference was coming from *other projects'* crons, which this file's
# private lock never held.
docker image prune -f --filter "until=24h" >/dev/null 2>&1 || true
