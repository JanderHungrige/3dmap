#!/usr/bin/env bash
#
# End-to-end smoke test for the render queue (doc 28).
#
#   scripts/r/tests/queue_smoke.sh [image]
#
# test_job_queue.R drives the state machine with a fake worker. This runs the real thing:
# a real render, in a real child process, polled over real HTTP while it works — on
# --cpus 1, because "does the service stay responsive on one core" is the question the
# wave recorded as open research and the only honest way to answer it is to measure.
#
# Timings here are on whatever box runs this. On Apple Silicon the image is emulated and
# roughly 7.7x slower than the Netcup host (doc 24), so treat wall-clock as an upper
# bound and poll latency as the number that matters.

set -euo pipefail

IMAGE="${1:-3dmap2-renderer:svc}"
NAME="relief-queue-smoke-$$"

cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT

pass() { printf '  \033[32mPASS\033[0m %s\n' "$1"; }
fail() { printf '  \033[31mFAIL\033[0m %s\n' "$1"; exit 1; }
info() { printf '       %s\n' "$1"; }

echo "Render queue smoke test: $IMAGE"

# The limits Wave 4 will deploy under, applied here so the measurement means something.
docker run -d --name "$NAME" --network none --cpus 1 --memory 1500m "$IMAGE" >/dev/null

for _ in $(seq 1 60); do
  docker exec "$NAME" curl -fsS http://127.0.0.1:8000/health >/dev/null 2>&1 && break
  sleep 1
done
docker exec "$NAME" curl -fsS http://127.0.0.1:8000/health >/dev/null 2>&1 \
  || fail "service never became healthy"

in_c() { docker exec "$NAME" "$@"; }

# ---------------------------------------------------------------- fixture
in_c Rscript -e '
  library(png); set.seed(3); w <- 256; h <- 256
  img <- array(0, dim = c(h, w, 4))
  img[, , 1] <- matrix(runif(w * h, 0, 0.35), h, w)
  img[, , 2] <- matrix(runif(w * h), h, w); img[, , 4] <- 1
  png::writePNG(img, "/work/s.png")
  writeLines(jsonlite::toJSON(list(width = w, height = h, minElevation = 0, scale = 0.02,
    metersPerPixel = 9.55, renderVersion = "smoke-q1"), auto_unbox = TRUE), "/work/s.json")
' >/dev/null 2>&1 || fail "could not write the fixture"

PARAMS='{"ambient_sunbreaks":8,"ray_maxsearch":150}'

# ---------------------------------------------------------------- 1. submit returns at once
SUBMIT_T="$(in_c curl -sS -o /tmp/sub -w '%{time_total}' -X POST \
  -F "heightmap=@/work/s.png" -F "meta=@/work/s.json" -F "params=$PARAMS" \
  http://127.0.0.1:8000/render)"
SUB="$(in_c cat /tmp/sub)"
JOB="$(printf '%s' "$SUB" | sed 's/.*"job_id":"\([0-9a-f]*\)".*/\1/')"
case "$SUB" in
  *'"state":"queued"'*) pass "POST /render returned a job id in ${SUBMIT_T}s" ;;
  *) fail "expected a queued job, got: $SUB" ;;
esac
# The point of the async transport: accepting work must not wait on doing it.
awk -v t="$SUBMIT_T" 'BEGIN { exit !(t < 1.0) }' \
  || fail "submit took ${SUBMIT_T}s — that is not an accept, that is a render"
pass "submit is an accept, not a render (< 1s)"

# ---------------------------------------------------------------- 2. poll while it renders
STAGES=""; SLOW=0; POLLS=0; MAXT=0
for _ in $(seq 1 120); do
  T="$(in_c curl -sS -o /tmp/j -w '%{time_total}' "http://127.0.0.1:8000/jobs/$JOB")"
  BODY="$(in_c cat /tmp/j)"
  STATE="$(printf '%s' "$BODY" | sed -n 's/.*"state":"\([a-z]*\)".*/\1/p')"
  STAGE="$(printf '%s' "$BODY" | sed -n 's/.*"stage":"\([a-z_]*\)".*/\1/p')"
  [ "$STATE" = "running" ] || [ "$STATE" = "queued" ] || break

  POLLS=$((POLLS + 1))
  awk -v t="$T" 'BEGIN { exit !(t > 0.2) }' && SLOW=$((SLOW + 1)) || true
  awk -v t="$T" -v m="$MAXT" 'BEGIN { exit !(t > m) }' && MAXT="$T" || true
  case " $STAGES " in *" $STAGE "*) : ;; *) [ -n "$STAGE" ] && STAGES="$STAGES $STAGE" ;; esac
done

info "polled ${POLLS}x during the render; slowest ${MAXT}s; over 200ms: ${SLOW}"
info "stages observed:${STAGES}"

[ "$POLLS" -ge 3 ] || fail "the render finished before it could be polled — use a bigger fixture"
# A handful of slow polls at stage boundaries is expected on one core; a majority is not.
awk -v s="$SLOW" -v p="$POLLS" 'BEGIN { exit !(s <= p / 4) }' \
  || fail "$SLOW of $POLLS polls exceeded 200ms — the render is blocking the event loop"
pass "the service stayed responsive on 1 vCore while rendering"

COUNT="$(printf '%s' "$STAGES" | wc -w | tr -d ' ')"
[ "$COUNT" -ge 2 ] || fail "only $COUNT distinct stage(s) observed:$STAGES"
pass "progress reported $COUNT distinct stages, observed rather than predicted"

# ---------------------------------------------------------------- 3. it finished
[ "$STATE" = "done" ] || fail "job ended in state '$STATE': $BODY"
pass "the render completed"

# ---------------------------------------------------------------- 4. the result is a png
read -r CTYPE BYTES < <(in_c curl -sS -o /tmp/r.png -w '%{content_type} %{size_download}' \
  "http://127.0.0.1:8000/jobs/$JOB/result"; echo)
[ "$CTYPE" = "image/png" ] || fail "result served as $CTYPE, not image/png"
pass "result is image/png ($BYTES bytes)"

in_c Rscript -e 'q <- dim(png::readPNG("/tmp/r.png")); if (length(q) != 3) quit(status = 1)' \
  >/dev/null 2>&1 || fail "the served bytes do not decode as a png"
pass "the served bytes decode as a real png"

CACHED="$(in_c sh -c 'ls -l /cache/*.png 2>/dev/null | awk "{print \$5}" | head -1')"
[ "$CACHED" = "$BYTES" ] || fail "served $BYTES bytes but the cache holds $CACHED"
pass "the served bytes are exactly the cached entry"

# ---------------------------------------------------------------- 5. identical request is a hit
HIT_T="$(in_c curl -sS -o /tmp/hit -w '%{time_total}' -X POST \
  -F "heightmap=@/work/s.png" -F "meta=@/work/s.json" -F "params=$PARAMS" \
  http://127.0.0.1:8000/render)"
HIT="$(in_c cat /tmp/hit)"
case "$HIT" in
  *'"cached":true'*) pass "an identical request is served from cache in ${HIT_T}s" ;;
  *) fail "expected a cache hit, got: $HIT" ;;
esac
case "$HIT" in
  *'"job_id"'*) fail "a cache hit created a job: $HIT" ;;
  *) pass "a cache hit creates no job" ;;
esac
awk -v t="$HIT_T" 'BEGIN { exit !(t < 1.0) }' || fail "cache hit took ${HIT_T}s"

# ---------------------------------------------------------------- 6. concurrency stays at one
in_c Rscript -e '
  library(png); for (i in 1:3) {
    set.seed(100 + i); w <- 192; h <- 192
    img <- array(0, dim = c(h, w, 4))
    img[, , 1] <- matrix(runif(w * h, 0, 0.35), h, w)
    img[, , 2] <- matrix(runif(w * h), h, w); img[, , 4] <- 1
    png::writePNG(img, sprintf("/work/m%d.png", i))
    writeLines(jsonlite::toJSON(list(width = w, height = h, minElevation = 0, scale = 0.02,
      metersPerPixel = 9.55, renderVersion = sprintf("smoke-m%d", i)), auto_unbox = TRUE),
      sprintf("/work/m%d.json", i))
  }' >/dev/null 2>&1

for i in 1 2 3; do
  in_c curl -sS -o /dev/null -X POST -F "heightmap=@/work/m$i.png" \
    -F "meta=@/work/m$i.json" -F "params=$PARAMS" http://127.0.0.1:8000/render
done

PEAK=1
for _ in $(seq 1 90); do
  # The renders are separate R processes; the parent is the one plumber runs in.
  N="$(in_c sh -c 'ps -eo comm | grep -c "^R$" || true')"
  [ -n "$N" ] && [ "$N" -gt "$PEAK" ] && PEAK="$N"
  REMAIN="$(in_c sh -c 'ls /work/*.out.png 2>/dev/null | wc -l' | tr -d ' ')"
  [ "$REMAIN" = "0" ] && break
  sleep 1
done
info "peak concurrent R processes (1 service + N renders): $PEAK"
[ "$PEAK" -le 2 ] || fail "$PEAK R processes — more than one render ran at a time"
pass "never more than one render process alongside the service"

# ---------------------------------------------------------------- 7. what Wave 4 must budget
MEM="$(in_c sh -c 'cat /sys/fs/cgroup/memory.peak 2>/dev/null || cat /sys/fs/cgroup/memory/memory.max_usage_in_bytes 2>/dev/null || echo ""')"
if [ -n "$MEM" ]; then
  info "peak container memory across all of the above: $((MEM / 1024 / 1024)) MB (cap 1500 MB)"
else
  info "peak container memory: unavailable on this kernel (needs cgroup v2 memory.peak)"
fi

echo
echo "All queue smoke checks passed."
