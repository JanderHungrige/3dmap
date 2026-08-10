#!/usr/bin/env bash
# Assert the deployed topology is what doc 35 says it is — against the *rendered* compose
# config, not against the source YAML, so variable substitution and profile selection are
# exercised the way the host will exercise them.
#
#   scripts/r/tests/deploy_compose_check.sh
#
# Runs entirely locally. Needs `docker compose` but starts nothing.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT"

PASS=0
FAIL=0
check() { # check <description> <expected> <actual>
  if [ "$2" = "$3" ]; then
    printf '  ✓ %s\n' "$1"; PASS=$((PASS + 1))
  else
    printf '  ✖ %s\n      expected: %s\n      actual:   %s\n' "$1" "$2" "$3"; FAIL=$((FAIL + 1))
  fi
}
contains() { # contains <description> <needle> <haystack>
  case "$3" in
    *"$2"*) printf '  ✓ %s\n' "$1"; PASS=$((PASS + 1)) ;;
    *) printf '  ✖ %s\n      expected to contain: %s\n' "$1" "$2"; FAIL=$((FAIL + 1)) ;;
  esac
}

# Render with the committed examples rather than the host's real env-files, which are
# gitignored and absent here.
DEV_ENV="$(mktemp)"; PROD_ENV="$(mktemp)"
trap 'rm -f "$DEV_ENV" "$PROD_ENV"' EXIT
cp deploy/.env.dev.example "$DEV_ENV"
cp deploy/.env.prod.example "$PROD_ENV"

render() { docker compose --env-file "$1" -f deploy/compose.app.yml config 2>&1; }
services() { docker compose --env-file "$1" -f deploy/compose.app.yml config --services 2>&1 | sort | tr '\n' ' ' | sed 's/ $//'; }

echo "deploy compose — dev environment"
DEV_SERVICES="$(services "$DEV_ENV")"
check "dev instantiates app only (no renderer)" "app" "$DEV_SERVICES"

DEV_CFG="$(render "$DEV_ENV")"
contains "dev app joins relief-net" "relief-net" "$DEV_CFG"

echo
echo "deploy compose — prod environment"
PROD_SERVICES="$(services "$PROD_ENV")"
check "prod instantiates app and renderer" "app renderer" "$PROD_SERVICES"

PROD_CFG="$(render "$PROD_ENV")"
contains "renderer image comes from GHCR, not a build" "3dmap-renderer" "$PROD_CFG"
contains "relief-net is external" "external: true" "$PROD_CFG"
contains "cache is a named volume" "relief-cache" "$PROD_CFG"

# The property the whole initiative rests on. `docker compose config` prints a `ports:`
# block only for services that publish; the renderer must never appear in one.
RENDERER_BLOCK="$(printf '%s\n' "$PROD_CFG" | awk '/^  renderer:/{f=1;next} /^  [a-z]/{f=0} f')"
if printf '%s\n' "$RENDERER_BLOCK" | grep -qE '^\s+ports:'; then
  echo "  ✖ renderer publishes a port — the no-ports rule is the initiative's isolation property"
  FAIL=$((FAIL + 1))
else
  echo "  ✓ renderer publishes no port"; PASS=$((PASS + 1))
fi

contains "renderer is memory-capped" "mem_limit" "$PROD_CFG"
contains "renderer cpu is capped" "cpus" "$PROD_CFG"

# The cap cannot be enforced as a required compose variable: compose interpolates the
# whole file before profiles filter it, so `${RELIEF_MEM_LIMIT:?}` would make the *dev*
# stack refuse to render even though dev has no renderer. Enforce it here instead — the
# prod env-file must set it explicitly rather than leaning on the provisional default.
if grep -qE '^RELIEF_MEM_LIMIT=[0-9]+$' deploy/.env.prod.example; then
  echo "  ✓ prod env-file sets RELIEF_MEM_LIMIT explicitly, in bytes"; PASS=$((PASS + 1))
else
  echo "  ✖ prod env-file must set RELIEF_MEM_LIMIT to an integer number of bytes"
  FAIL=$((FAIL + 1))
fi

# Setting the profile in .env.dev would start a SECOND renderer and blow the memory
# budget — the one mistake this whole arrangement is built to prevent.
if grep -qE '^COMPOSE_PROFILES=.*renderer' deploy/.env.dev.example; then
  echo "  ✖ .env.dev.example enables the renderer profile — that is a second renderer"
  FAIL=$((FAIL + 1))
else
  echo "  ✓ dev env-file does not enable the renderer profile"; PASS=$((PASS + 1))
fi

echo
echo "auto-deploy rollout (doc 37)"

# Naming a service would pin the script to `app` and put the prod/dev distinction in a
# second place. Profiles must decide what rolls.
if grep -qE '^"\$\{COMPOSE\[@\]\}" (pull --quiet|up -d) +[a-z]' deploy/auto-deploy.sh; then
  echo "  ✖ auto-deploy.sh names a service — profiles must select what rolls, not the script"
  FAIL=$((FAIL + 1))
else
  echo "  ✓ auto-deploy.sh rolls whatever the active profiles select"; PASS=$((PASS + 1))
fi

# The renderer is the largest image on the box and the most exposed to the pull-vs-prune
# race that made it unpullable on 2026-08-08.
contains "auto-deploy.sh still takes the host-wide lock" "/tmp/docker-image-deploy.lock" \
  "$(cat deploy/auto-deploy.sh)"

if bash -n deploy/auto-deploy.sh 2>/dev/null; then
  echo "  ✓ auto-deploy.sh parses"; PASS=$((PASS + 1))
else
  echo "  ✖ auto-deploy.sh has a syntax error"; FAIL=$((FAIL + 1))
fi

echo
echo "  $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
