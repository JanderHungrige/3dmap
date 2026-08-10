#!/usr/bin/env bash
# Measure what the renderer may actually have on this box, then say what the cap should be.
#
#   scripts/measure-relief-limits.sh                 # measure only (safe, read-only)
#   scripts/measure-relief-limits.sh --render        # also run a `crazy` render and watch RSS
#
# Run this ON THE HOST (159.195.148.193), with every stack up. Doc 38.
#
# Why a script rather than a paragraph of instructions: every cap discussed for this
# renderer so far has been arithmetic on top of a number nobody measured. The box has 4 GB
# shared with BattleFuel, Förderung and 3dmap-server, and one OOM kill already on record
# (2026-08-04, a next-server at ~2.67 GB RSS). The cap is also what the quality ladder is
# derived from — doc 22 reads the cgroup limit — so guessing it low silently lowers the
# maximum resolution users are offered, and guessing it high risks the neighbours.
#
# Read-only unless --render is passed. It starts nothing and changes nothing.
set -uo pipefail

RENDER=0
[ "${1:-}" = "--render" ] && RENDER=1

hr() { printf '\n%s\n' "──────────────────────────────────────────────────────────────"; }

hr
echo "1. THE BUDGET — memory on this box, right now"
hr
free -m 2>/dev/null || echo "(free unavailable)"
echo
echo "MemAvailable is the number that matters: it counts reclaimable cache, so it is what"
echo "the kernel could actually hand out without swapping or evicting something live."

hr
echo "2. WHO IS USING IT — every container, sorted by memory"
hr
docker stats --no-stream --format 'table {{.Name}}\t{{.MemUsage}}\t{{.MemPerc}}\t{{.CPUPerc}}' 2>/dev/null \
  | (read -r header; echo "$header"; sort -k2 -h -r)

hr
echo "3. WHAT THE RENDERER IS CAPPED AT TODAY"
hr
RENDERER="$(docker ps --filter 'name=renderer' --format '{{.Names}}' | head -1)"
if [ -z "$RENDERER" ]; then
  echo "No renderer container running. Start the prod stack first:"
  echo "  docker compose --env-file deploy/.env.prod -f deploy/compose.app.yml up -d"
else
  LIMIT="$(docker inspect "$RENDERER" -f '{{.HostConfig.Memory}}')"
  echo "container:        $RENDERER"
  echo "mem_limit:        $LIMIT bytes ($((LIMIT / 1024 / 1024)) MiB)"
  echo "cpus:             $(docker inspect "$RENDERER" -f '{{.HostConfig.NanoCpus}}' | awk '{printf "%.2f", $1/1e9}')"
  echo
  echo "What the service itself reports it may use — this is the ladder's input (doc 22):"
  docker exec "$RENDERER" sh -c 'curl -fsS "http://127.0.0.1:${RELIEF_PORT:-8000}/capabilities?max_texture_px=8192"' 2>/dev/null \
    | head -c 400 || echo "(capabilities unreachable — is it healthy?)"
  echo
fi

hr
echo "4. HAS THIS BOX OOM-KILLED ANYTHING?"
hr
(dmesg -T 2>/dev/null || sudo dmesg -T 2>/dev/null || echo "") \
  | grep -iE 'out of memory|oom-kill|killed process' | tail -10 \
  || echo "(dmesg unreadable without sudo — re-run with sudo for this section)"
echo
echo "A hit here is not automatically this project's fault, but any NEW line after a"
echo "'crazy' render is a cap that is too high."

if [ "$RENDER" -eq 1 ] && [ -n "${RENDERER:-}" ]; then
  hr
  echo "5. PEAK RSS OF THE PAIR, DURING A REAL RENDER"
  hr
  echo "Sampling the renderer's memory every second. Submit a 'crazy' render from the app"
  echo "now — the ladder's top level, not 'high'. Sampling stops after 15 idle minutes."
  echo
  PEAK=0
  IDLE=0
  while [ "$IDLE" -lt 900 ]; do
    # Container total: the plumber process AND the callr worker (doc 28), which is the
    # pair the cap has to cover.
    USED="$(docker stats --no-stream --format '{{.MemUsage}}' "$RENDERER" 2>/dev/null | awk '{print $1}')"
    BYTES="$(printf '%s' "$USED" | awk '
      /GiB/ {gsub("GiB","");print $1*1024*1024*1024; next}
      /MiB/ {gsub("MiB","");print $1*1024*1024;      next}
      /KiB/ {gsub("KiB","");print $1*1024;           next}
      {print 0}')"
    BYTES="${BYTES%.*}"
    if [ -n "$BYTES" ] && [ "$BYTES" -gt "$PEAK" ] 2>/dev/null; then
      PEAK="$BYTES"
      printf '\r  peak so far: %s MiB   ' "$((PEAK / 1024 / 1024))"
      IDLE=0
    else
      IDLE=$((IDLE + 1))
    fi
    sleep 1
  done
  echo
  echo "  PEAK: $PEAK bytes ($((PEAK / 1024 / 1024)) MiB)"
fi

hr
echo "WHAT TO DO WITH THESE NUMBERS"
hr
cat <<'GUIDE'
Set RELIEF_MEM_LIMIT in deploy/.env.prod, in BYTES (an interpolated mem_limit is cast to
an integer, so "1500m" fails):

    cap  =  peak RSS at `crazy`  ×  1.3     (headroom for fragmentation and the worker)

then sanity-check it against the budget:

    cap  ≤  MemAvailable  −  1 GB           (leave the neighbours room to breathe)

If those two disagree, the SMALLER wins and the quality ladder shrinks with it. That is a
real product outcome to report — the maximum resolution users can ask for drops — not a
number to round up. Record both figures in .mdd/docs/38-relief-resource-limits.md so the
next person can see what the cap was derived from.

Then re-run this script with the new cap in place and confirm section 3's `capabilities`
still offers a ladder you are happy to ship.
GUIDE
