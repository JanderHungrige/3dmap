#!/usr/bin/env bash
#
# End-to-end smoke test across both containers (doc 29).
#
#   scripts/r/tests/compose_smoke.sh
#
# The other suites each prove one layer. This proves the wiring: the app container talks
# to the renderer container over the compose network, through the same /api/relief routes
# a browser will use — and the renderer is reachable from nowhere else.
#
# The checks themselves live in scripts/relief-compose-driver.mjs and run *inside* the app
# container, because that is the only place `http://renderer:8000` resolves. If they could
# be run from the host, the isolation this whole initiative rests on would be broken.

set -euo pipefail

pass() { printf '  \033[32mPASS\033[0m %s\n' "$1"; }
fail() { printf '  \033[31mFAIL\033[0m %s\n' "$1"; docker compose logs --tail 40 2>&1 | tail -40; exit 1; }

CREATED_ENV=0
cleanup() {
  docker compose down -v >/dev/null 2>&1 || true
  # Only ever remove a .env this script created; never touch the developer's own.
  [ "$CREATED_ENV" = "1" ] && rm -f .env
  rm -f /tmp/relief-hm.png /tmp/relief-hm.json
}
trap cleanup EXIT

echo "Compose smoke test: app + renderer"

# compose's `env_file: .env` is mandatory on Compose < 2.24 (no `required: false`), so a
# fresh clone cannot `docker compose up` at all without this. Mirrors what a developer
# does, and is removed again on the way out.
if [ ! -f .env ]; then
  cp .env.example .env
  CREATED_ENV=1
  echo "  (no .env — copied .env.example for the duration of this test)"
fi

# --build is not optional. Without it compose reuses whatever `3dmap2-app:local` already
# exists, and this test will happily pass against an image built weeks ago — which is how
# the first run reported 404 for every /api/relief route while /api/health answered fine.
# A smoke test that can silently exercise stale code is worse than no smoke test.
echo "  building images (the renderer is emulated on Apple Silicon — this is slow)..."
docker compose up -d --build || fail "compose up --build failed"
APP="$(docker compose ps -q app)"
[ -n "$APP" ] || fail "the app container is not running"

# ---------------------------------------------------------------- the renderer is not public
# Before anything else: if this succeeds, the compose file has published the renderer and
# every isolation guarantee in this wave is void.
if curl -fsS --max-time 3 http://127.0.0.1:8000/health >/dev/null 2>&1; then
  fail "the renderer answered on a host port — compose must not publish it"
fi
pass "the renderer publishes no host port"

# ---------------------------------------------------------------- fixture, built on the host
# pngjs is a devDependency and the app's standalone image does not carry it, so the
# heightmap is made here and copied in.
node -e '
  const { PNG } = require("pngjs"); const fs = require("fs");
  const w = 320, h = 320; const png = new PNG({ width: w, height: h });
  let s = 7; const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let i = 0; i < w * h; i++) {
    png.data[i * 4] = Math.floor(rnd() * 90);
    png.data[i * 4 + 1] = Math.floor(rnd() * 255);
    png.data[i * 4 + 2] = 0;
    png.data[i * 4 + 3] = 255;
  }
  fs.writeFileSync("/tmp/relief-hm.png", PNG.sync.write(png));
  fs.writeFileSync("/tmp/relief-hm.json", JSON.stringify({ width: w, height: h,
    minElevation: 0, scale: 0.02, metersPerPixel: 9.55, renderVersion: "compose-1" }));
' || fail "could not build the heightmap fixture (run npm install first)"

docker cp /tmp/relief-hm.png "$APP:/tmp/hm.png" >/dev/null
docker cp /tmp/relief-hm.json "$APP:/tmp/hm.json" >/dev/null
docker cp scripts/relief-compose-driver.mjs "$APP:/tmp/driver.mjs" >/dev/null

# ---------------------------------------------------------------- everything else, from inside
#
# Target the container's own hostname, not 127.0.0.1. Docker sets HOSTNAME to the
# container id and Next.js standalone binds to exactly that interface — the startup line
# reads "Local: http://<container-id>:3000" — so loopback inside the container answers
# nothing. Published ports still work (they DNAT to the container IP), which is why this
# is invisible in production and fatal here.
docker exec "$APP" sh -c 'node /tmp/driver.mjs "http://$(hostname):3000"' \
  || fail "the driver reported a failure"

echo
echo "All compose smoke checks passed."
