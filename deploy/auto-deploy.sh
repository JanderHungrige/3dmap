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

# Serialize across all invocations (cron fires this for both prod AND dev). Two overlapping
# runs racing the same image pull corrupt the containerd content store — a single global
# lock makes a slow pull skip the next tick instead of racing it.
exec 9>/tmp/3dmap-auto-deploy.lock
if ! flock -n 9; then
  echo "auto-deploy: another run holds the lock — skipping this tick"
  exit 0
fi

COMPOSE=(docker compose --env-file "$ENV_FILE" -f deploy/compose.app.yml)

# Pull the app image; `up -d` recreates the service only if the digest actually changed,
# so this is a cheap no-op when there's nothing new.
"${COMPOSE[@]}" pull --quiet app
"${COMPOSE[@]}" up -d app

# Reclaim space from superseded image layers — but only ones that have been dangling a
# while.
#
# The unfiltered form ran here every minute and corrupted every attempt to pull the
# rayshader renderer image (2026-08-08). `docker image prune -f` deletes dangling layers
# across the WHOLE host, and a layer being extracted right now is not yet referenced by
# any tag — so a pull that takes longer than one minute has its half-written snapshot
# deleted underneath it. The symptom is an extraction failure naming a file that should
# exist: "link .../zipinfo", "mkdir .../rocker_scripts", "lchown .../libLLVM.so.19.1:
# no such file or directory", and a different file each attempt.
#
# This was never specific to this project: any concurrent pull on this box, including
# BattleFuel's and Förderung's, was exposed to the same one-minute window.
#
# `until=24h` keeps the space-reclaim intent while making it impossible to touch anything
# a running pull cares about. The flock above still only serialises auto-deploy against
# itself; a manual pull that wants the same protection should take the lock explicitly:
#   flock /tmp/3dmap-auto-deploy.lock docker pull <image>
docker image prune -f --filter "until=24h" >/dev/null 2>&1 || true
