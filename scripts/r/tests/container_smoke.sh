#!/usr/bin/env bash
#
# Smoke test for the render container (doc 23).
#
#   scripts/r/tests/container_smoke.sh [image]
#
# Assumes the image already exists — build it with:
#   docker build --platform linux/amd64 -f Dockerfile.renderer -t 3dmap2-renderer:dev .
#
# Asserts the properties the wave actually promised, not just that something ran.

set -euo pipefail

IMAGE="${1:-3dmap2-renderer:dev}"
WORK="$(mktemp -d)"
# mktemp -d is mode 700 and owned by the host user, while the container runs as uid
# 10001. On Linux that is a straight permission denial; macOS Docker Desktop masks it
# entirely because its fuse bind mounts ignore uid, so this only shows up on CI and on
# the real host.
chmod 777 "$WORK"
trap 'rm -rf "$WORK"' EXIT

pass() { printf '  \033[32mPASS\033[0m %s\n' "$1"; }
fail() { printf '  \033[31mFAIL\033[0m %s\n' "$1"; exit 1; }

echo "Render container smoke test: $IMAGE"

# Two hard-won rules in this file:
#
# 1. Capture into a variable; never pipe into `grep -q`. Under `set -o pipefail`, grep -q
#    exits at its first match, closing the pipe, so `docker run` dies of SIGPIPE and the
#    pipeline reports failure *because the check succeeded*.
# 2. Prefer an exit status to matching stdout. `R -q -e` echoes the expression it runs, so
#    a check for "ok" happily matched the `cat('ok')` in the echoed source and passed
#    while rayshader was failing to load. Both of this script's early false readings came
#    from asserting on text; exit codes cannot be fooled that way.

# ---------------------------------------------------------------- 1. library loads
if docker run --rm --entrypoint Rscript "$IMAGE" \
     -e "suppressMessages(library(rayshader))" >/dev/null 2>&1; then
  pass "rayshader loads"
else
  fail "rayshader does not load — a dependency or system library is missing"
fi

# ---------------------------------------------------------------- 2. non-root
UID_IN="$(docker run --rm --entrypoint id "$IMAGE" -u)"
if [ "$UID_IN" != "0" ]; then
  pass "runs as non-root (uid $UID_IN)"
else
  fail "runs as root"
fi

# ---------------------------------------------------------------- 3. no token
ENV_OUT="$(docker run --rm --entrypoint env "$IMAGE" 2>/dev/null || true)"
if printf '%s' "$ENV_OUT" | grep -i 'mapbox\|token' >/dev/null; then
  fail "a Mapbox token or token-like variable is present in the image environment"
else
  pass "no Mapbox token in the environment"
fi

# ---------------------------------------------------------------- 4. renders offline
# Build a heightmap with the container's own R, so the test needs no Node toolchain.
docker run --rm -v "$WORK:/work" --entrypoint Rscript "$IMAGE" -e '
  suppressPackageStartupMessages({library(png); library(jsonlite)})
  nx <- 48; ny <- 40
  elev <- outer(seq_len(ny), seq_len(nx),
                function(y, x) 300 + 700 * (0.5 * sin(x / 7) * cos(y / 5)))
  lo <- min(elev); hi <- max(elev); sc <- max((hi - lo) / 65535, 1e-6)
  u16 <- round((elev - lo) / sc)
  img <- array(0, dim = c(ny, nx, 4))
  img[, , 1] <- bitwShiftR(u16, 8) / 255
  img[, , 2] <- bitwAnd(u16, 255L) / 255
  img[, , 4] <- 1
  writePNG(img, "/work/h.png")
  write(toJSON(list(width = nx, height = ny, metersPerPixel = 9.55,
                    minElevation = lo, scale = sc, renderVersion = "smoke"),
               auto_unbox = TRUE, digits = NA), "/work/h.json")
' >/dev/null 2>&1

# The real assertion: this must succeed with the network switched off entirely.
#
# The entrypoint is explicit since Wave 2: the image's default ENTRYPOINT is now the
# HTTP service (doc 27), and render_cli.R remains available for the calibration sweep
# and for this check.
if docker run --rm --network none -v "$WORK:/work" \
     --entrypoint Rscript "$IMAGE" /app/r/render_cli.R \
     --heightmap /work/h.png --meta /work/h.json --out /work/relief.png \
     --no-ambient --max-edge 48 > "$WORK/report.json" 2>"$WORK/err.txt"; then
  pass "rendered with --network none"
else
  echo "--- stderr ---"; cat "$WORK/err.txt"
  fail "render failed with the network disabled"
fi

if [ -s "$WORK/relief.png" ]; then
  SIZE=$(wc -c < "$WORK/relief.png" | tr -d ' ')
  pass "wrote a relief png (${SIZE} bytes)"
else
  fail "no relief png produced"
fi

if grep "\"total\"" "$WORK/report.json" >/dev/null; then
  pass "reported per-stage timings"
  echo "  $(cat "$WORK/report.json")"
else
  fail "no timings in the report"
fi

echo "All container checks passed."
