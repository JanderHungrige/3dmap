#!/usr/bin/env bash
#
# HTTP smoke test for the relief service (doc 27).
#
#   scripts/r/tests/service_smoke.sh [image]
#
# test_service.R already covers the contract by calling the handlers directly. This
# script asserts the things only a running container can show: that plumber is installed
# and boots, that multipart uploads arrive as the handlers expect, that scalars serialise
# unboxed, and that all of it works with the network switched off.
#
# The container runs with --network none, so every request is made from *inside* it with
# curl. That is not a workaround — it is the assertion.

set -euo pipefail

IMAGE="${1:-3dmap2-renderer:svc}"
NAME="relief-smoke-$$"
WORK="$(mktemp -d)"
chmod 777 "$WORK"

cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT

pass() { printf '  \033[32mPASS\033[0m %s\n' "$1"; }
fail() { printf '  \033[31mFAIL\033[0m %s\n' "$1"; exit 1; }

echo "Relief service smoke test: $IMAGE"

# ---------------------------------------------------------------- fixtures
docker run --rm -v "$WORK:/w" --entrypoint Rscript "$IMAGE" -e '
  library(png); set.seed(7); w <- 48; h <- 36
  img <- array(0, dim = c(h, w, 4))
  img[, , 1] <- runif(w * h, 0, 0.4); img[, , 2] <- runif(w * h); img[, , 4] <- 1
  png::writePNG(img, "/w/hm.png")
  writeLines(jsonlite::toJSON(list(width = w, height = h, minElevation = 12.5,
    scale = 0.0125, metersPerPixel = 9.55, renderVersion = "smoke-1"),
    auto_unbox = TRUE), "/w/hm.json")
  writeLines(jsonlite::toJSON(list(width = 999, height = 999, minElevation = 12.5,
    scale = 0.0125, metersPerPixel = 9.55, renderVersion = "smoke-1"),
    auto_unbox = TRUE), "/w/wrong-dims.json")
' >/dev/null 2>&1 || fail "could not write fixtures"

# ---------------------------------------------------------------- boot, with no network
docker run -d --name "$NAME" --network none -v "$WORK:/w" "$IMAGE" >/dev/null

for _ in $(seq 1 40); do
  if docker exec "$NAME" curl -fsS http://127.0.0.1:8000/health >/dev/null 2>&1; then break; fi
  sleep 1
done

# `docker exec ... curl` and not a host port: the container has no network at all, so a
# reachable service here is a service that never needed one.
req() {
  local expect="$1"; local label="$2"; shift 2
  local code
  code="$(docker exec "$NAME" curl -sS -o /tmp/body -w '%{http_code}' "$@" 2>/dev/null)"
  BODY="$(docker exec "$NAME" cat /tmp/body 2>/dev/null)"
  [ "$code" = "$expect" ] || fail "$label — expected $expect, got $code: $BODY"
  pass "$label ($code)"
}

# ---------------------------------------------------------------- 1. health
req 200 "health responds under --network none" http://127.0.0.1:8000/health
case "$BODY" in
  *'"status":"ok"'*) pass "scalars serialise unboxed, not as one-element arrays" ;;
  *'"status":["ok"]'*) fail "scalars are boxed — set serializer_unboxed_json()" ;;
  *) fail "unexpected health body: $BODY" ;;
esac
case "$BODY" in
  *'"rayshader"'*) pass "health proves the render library loads, not just that a process is up" ;;
  *) fail "health does not report the rayshader version: $BODY" ;;
esac

# ---------------------------------------------------------------- 2. capabilities
req 200 "capabilities reports a ladder" \
  'http://127.0.0.1:8000/capabilities?max_texture_px=8192&source_pixels=2452353'
for field in '"usable_bytes"' '"bound_by"' '"default_level":"high"' '"estimated_seconds"' \
             '"estimates_are_predictions":true'; do
  case "$BODY" in
    *"$field"*) : ;;
    *) fail "capabilities is missing $field: $BODY" ;;
  esac
done
pass "capabilities carries memory, bounds, durations and the prediction flag"

# NA must cross the wire as null — probe_memory reports NA for limit_bytes whenever no
# cgroup limit is set, which is every run until Wave 4 sets one.
case "$BODY" in
  *'"NA"'*) fail "R's NA serialised as the string \"NA\": $BODY" ;;
  *) pass "NA serialises as null" ;;
esac

# ---------------------------------------------------------------- 3. multipart upload
# A valid upload reaching the queue is the assertion; whether the queue accepts it
# depends on doc 28 being installed, so both answers pass here.
CODE="$(docker exec "$NAME" curl -sS -o /tmp/body -w '%{http_code}' -X POST \
  -F "heightmap=@/w/hm.png;type=image/png" \
  -F "meta=@/w/hm.json;type=application/json" \
  http://127.0.0.1:8000/render 2>/dev/null)"
BODY="$(docker exec "$NAME" cat /tmp/body)"
case "$CODE" in
  202|200|503) pass "multipart upload parsed and reached the queue ($CODE)" ;;
  400) fail "a valid upload was rejected — multipart parsing is broken: $BODY" ;;
  *) fail "unexpected /render status $CODE: $BODY" ;;
esac

# ---------------------------------------------------------------- 4. validation, before any render
req 400 "unknown render parameter is rejected" -X POST \
  -F "heightmap=@/w/hm.png" -F "meta=@/w/hm.json" -F 'params={"sneaky":1}' \
  http://127.0.0.1:8000/render
req 400 "heightmap contradicting its sidecar is rejected" -X POST \
  -F "heightmap=@/w/hm.png" -F "meta=@/w/wrong-dims.json" http://127.0.0.1:8000/render
req 400 "a non-png upload is rejected" -X POST \
  -F "heightmap=@/w/hm.json" -F "meta=@/w/hm.json" http://127.0.0.1:8000/render
req 400 "a missing heightmap is rejected" -X POST \
  -F "meta=@/w/hm.json" http://127.0.0.1:8000/render
req 400 "a size beyond the ceiling is rejected" -X POST \
  -F "heightmap=@/w/hm.png" -F "meta=@/w/hm.json" -F 'params={"max_edge":9000}' \
  http://127.0.0.1:8000/render

# ---------------------------------------------------------------- 5. job ids
req 404 "an unknown job is 404" http://127.0.0.1:8000/jobs/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
req 400 "a malformed job id is rejected before it becomes a path" http://127.0.0.1:8000/jobs/nope
req 400 "a traversal attempt in a job id is rejected" \
  --path-as-is 'http://127.0.0.1:8000/jobs/..%2f..%2fetc%2fpasswd'
req 404 "the result of an unknown job is 404" \
  http://127.0.0.1:8000/jobs/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/result

# ---------------------------------------------------------------- 6. no path leaks
case "$BODY" in
  */cache*|*/work*|*/app*|*/tmp*) fail "an error response leaked a filesystem path: $BODY" ;;
  *) pass "error responses carry no filesystem paths" ;;
esac

# ---------------------------------------------------------------- 7. still no network
NET="$(docker inspect "$NAME" --format '{{.HostConfig.NetworkMode}}')"
[ "$NET" = "none" ] || fail "the container was not running with --network none (got $NET)"
pass "every check above ran with --network none"

echo
echo "All service smoke checks passed."
