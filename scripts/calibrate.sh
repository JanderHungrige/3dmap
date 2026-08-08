#!/usr/bin/env bash
#
# Measure what a rayshader render actually costs on THIS machine (doc 24).
#
#   scripts/calibrate.sh [image] [output.json]
#
# Produces the two constants the quality ladder is derived from — bytes per pixel and
# seconds per pixel — plus the ladder itself, and prints a table you can paste back.
#
# Run this on the Hetzner host. Numbers taken on an Apple Silicon dev machine are
# emulated (rocker/geospatial is amd64 only, doc 23) and describe QEMU, not the renderer;
# the report stamps `emulated: true` so such a run cannot be mistaken for a real one.

set -euo pipefail

IMAGE="${1:-3dmap2-renderer:dev}"
OUT="${2:-calibration-$(hostname -s).json}"
WORK="$(mktemp -d)"
# mktemp -d is mode 700 and owned by the host user, while the container runs as uid
# 10001. On Linux that is a straight permission denial; macOS Docker Desktop masks it
# entirely because its fuse bind mounts ignore uid, so this only shows up on CI and on
# the real host.
chmod 777 "$WORK"
trap 'rm -rf "$WORK"' EXIT

# Memory ceiling for each run. Generous enough to see the trend, small enough that an
# over-large render is killed rather than swapping the whole box.
RUN_MEMORY="${RUN_MEMORY:-1500m}"
# Matrix edges to sweep. Costs scale with the square, so this spans ~64x in pixel count.
SIZES="${SIZES:-256 512 768 1024 1408}"
# ray_shade exits early on smooth ground, so a single roughness would fit a model that is
# optimistic exactly where real mountains are not.
ROUGHNESS="${ROUGHNESS:-300 1500}"

echo "Calibrating $IMAGE"
echo "  sizes:      $SIZES"
echo "  roughness:  $ROUGHNESS m relief"
echo "  memory cap: $RUN_MEMORY per run"
echo

HOST_ARCH="$(uname -m)"
IMAGE_ARCH="$(docker image inspect "$IMAGE" --format '{{.Architecture}}')"
EMULATED=false
EMULATED_R=FALSE   # R spells its booleans in capitals; a bare `true` parses as a symbol
if [ "$HOST_ARCH" != "x86_64" ] && [ "$IMAGE_ARCH" = "amd64" ]; then
  EMULATED=true
  EMULATED_R=TRUE
  echo "  !! host is $HOST_ARCH, image is $IMAGE_ARCH — timings will be EMULATED"
  echo
fi

RUNS_JSONL="$WORK/runs.jsonl"
: > "$RUNS_JSONL"

for relief in $ROUGHNESS; do
  for n in $SIZES; do
    printf '  %5s x %-5s relief=%-5s ' "$n" "$n" "$relief"

    # Heightmap built by the container's own R, so no Node toolchain is needed on the host.
    docker run --rm -v "$WORK:/work" --entrypoint Rscript "$IMAGE" -e "
      suppressPackageStartupMessages({library(png); library(jsonlite)})
      n <- $n; relief <- $relief
      elev <- outer(seq_len(n), seq_len(n), function(x, y)
        300 + relief * (0.5 * sin(x / 23) * cos(y / 17) + 0.3 * sin(x / 4) * sin(y / 3)))
      lo <- min(elev); hi <- max(elev); sc <- max((hi - lo) / 65535, 1e-6)
      u16 <- round((elev - lo) / sc)
      img <- array(0, dim = c(n, n, 4))
      img[, , 1] <- bitwShiftR(u16, 8) / 255
      img[, , 2] <- bitwAnd(u16, 255L) / 255
      img[, , 4] <- 1
      writePNG(img, '/work/h.png')
      write(toJSON(list(width = n, height = n, metersPerPixel = 9.55,
                        minElevation = lo, scale = sc, renderVersion = 'calib'),
                   auto_unbox = TRUE, digits = NA), '/work/h.json')
    " >/dev/null 2>&1

    rm -f "$WORK/report.json" "$WORK/peak.txt"

    # Peak memory comes from sampling the container's own cgroup, not /usr/bin/time:
    # with multicore shading, ray_shade and ambient_shade fork workers whose memory
    # /usr/bin/time cannot see, and the cgroup total is what predicts an OOM kill.
    #
    # Sampled rather than read from memory.peak, which needs kernel 5.19+ and is absent
    # on this Docker Desktop VM — the first calibration run reported NA for every size.
    # A 50 ms sampler over memory.current works on both cgroup v1 and v2.
    STATUS=0
    docker run --rm --network none --memory="$RUN_MEMORY" -v "$WORK:/work" \
      --entrypoint /bin/sh "$IMAGE" -c '
        usage() {
          cat /sys/fs/cgroup/memory.current 2>/dev/null && return
          cat /sys/fs/cgroup/memory/memory.usage_in_bytes 2>/dev/null && return
          echo 0
        }
        ( while :; do usage; sleep 0.05; done > /work/samples.txt ) &
        SAMPLER=$!
        Rscript /app/r/render_cli.R --heightmap /work/h.png --meta /work/h.json \
          --out /work/relief.png --max-edge 0 --ambient-sunbreaks 8 > /work/report.json 2>/dev/null
        RC=$?
        kill $SAMPLER 2>/dev/null
        sort -n /work/samples.txt 2>/dev/null | tail -1
        exit $RC
      ' > "$WORK/peak.txt" 2>/dev/null || STATUS=$?

    PEAK="$(tail -1 "$WORK/peak.txt" 2>/dev/null | tr -d '[:space:]' || true)"
    # JSON has no NA. Anything non-numeric becomes null so the report stays parseable.
    case "$PEAK" in
      ''|*[!0-9]*) PEAK=null ;;
    esac

    # A run that dies is data: it marks the ceiling. Record and carry on.
    if [ "$STATUS" -ne 0 ] || [ ! -s "$WORK/report.json" ]; then
      echo "OOM/failed (exit $STATUS)"
      printf '{"ok":false,"pixels":%d,"relief":%d,"peak_bytes":null,"report":null}\n' \
        "$((n * n))" "$relief" >> "$RUNS_JSONL"
      continue
    fi

    TIMINGS="$(cat "$WORK/report.json")"
    TOTAL="$(printf '%s' "$TIMINGS" | sed -n 's/.*"total":\([0-9.]*\).*/\1/p')"
    echo "peak=${PEAK} bytes  total=${TOTAL}s"
    printf '{"ok":true,"pixels":%d,"relief":%d,"peak_bytes":%s,"report":%s}\n' \
      "$((n * n))" "$relief" "${PEAK:-null}" "$TIMINGS" >> "$RUNS_JSONL"
  done
done

echo
echo "Fitting the cost model..."

cp "$RUNS_JSONL" "$WORK/runs-in.jsonl"
docker run --rm -v "$WORK:/work" -v "$PWD/scripts/r:/r:ro" --entrypoint Rscript "$IMAGE" -e "
  suppressPackageStartupMessages(library(jsonlite))
  source('/r/fit_cost_model.R'); source('/r/memory.R')

  lines <- readLines('/work/runs-in.jsonl', warn = FALSE)
  runs <- lapply(lines, function(l) {
    r <- fromJSON(l, simplifyVector = TRUE)
    list(ok = isTRUE(r\$ok), pixels = r\$pixels, relief = r\$relief,
         peak_bytes = if (is.null(r\$peak_bytes)) NA_real_ else as.numeric(r\$peak_bytes),
         timings = if (is.null(r\$report)) list() else as.list(r\$report\$timings))
  })

  model <- fit_cost_model(runs)
  probe <- probe_memory()
  source_px <- max(vapply(runs, function(r) as.numeric(r\$pixels), numeric(1)))
  # Every fitted constant is passed, including the intercept: the ladder must plan
  # against the memory left AFTER R's own resident footprint, not the whole allowance.
  ladder <- tryCatch(
    derive_ladder(
      usable_bytes = usable_bytes(probe),
      bytes_per_pixel = model\$bytes_per_pixel\$slope,
      source_pixels = source_px,
      memory_intercept_bytes = max(model\$bytes_per_pixel\$intercept, 0),
      seconds_per_pixel = model\$seconds_total\$slope,
      seconds_intercept = model\$seconds_total\$intercept
    ),
    error = function(e) {
      cat('\n  ladder       : REFUSED —', conditionMessage(e), '\n')
      NULL
    }
  )

  out <- list(
    host = list(arch = Sys.info()[['machine']], emulated = $EMULATED_R,
                cores = parallel::detectCores(),
                memory_source = probe\$source,
                memory_limit_bytes = probe\$limit_bytes,
                usable_bytes = usable_bytes(probe)),
    runs = runs, model = model, ladder = ladder
  )
  write(toJSON(out, auto_unbox = TRUE, digits = NA, null = 'null'), '/work/calibration.json')

  cat('\n  bytes/pixel   :', signif(model\$bytes_per_pixel\$slope, 4),
      ' (intercept', signif(model\$bytes_per_pixel\$intercept / 1e6, 4), 'MB,',
      'residual', signif(model\$bytes_per_pixel\$residual_pct, 3), '%)\n')
  cat('  seconds/pixel :', signif(model\$seconds_total\$slope, 4),
      ' (residual', signif(model\$seconds_total\$residual_pct, 3), '%)\n')
  cat('  runs fitted   :', model\$runs_fitted, '  failed:', model\$runs_failed, '\n')
  if (!is.null(ladder)) {
    cat('  bound by      :', ladder\$bound_by, '\n')
    cat('  shading budget:', signif(ladder\$budget\$shading_bytes / 1e6, 4), 'MB of',
        signif(ladder\$budget\$usable_bytes / 1e6, 4), 'MB usable',
        '(intercept', signif(ladder\$budget\$memory_intercept_bytes / 1e6, 4), 'MB)\n\n')
    cat('  level        max_edge     est. seconds\n')
    for (nm in names(ladder\$levels)) {
      lv <- ladder\$levels[[nm]]
      cat(sprintf('  %-12s %8d %16.1f%s\n', nm, lv\$max_edge, lv\$estimated_seconds,
                  if (nm == ladder\$default_level) '   (default)' else ''))
    }
  }
"

cp "$WORK/calibration.json" "$OUT"
echo
echo "Wrote $OUT"
if [ "$EMULATED" = true ]; then
  echo "NOTE: emulated run — these timings describe QEMU, not the renderer."
fi
