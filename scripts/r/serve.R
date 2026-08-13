#!/usr/bin/env Rscript
#
# The transport shell for the relief service (doc 27).
#
# Everything this file does is plumbing: read the environment, build the dependency list,
# translate a plumber request into plain arguments, and translate a plain
# list(status, body) back into a response. All of the behaviour lives in service.R, which
# is why that file can be tested without a server and this one has nothing to test.
#
#   Rscript scripts/r/serve.R          (the container's ENTRYPOINT)

suppressPackageStartupMessages({
  library(plumber)
  library(jsonlite)
})

this_file <- sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value = TRUE)[1])
this_dir <- dirname(normalizePath(this_file))
source(file.path(this_dir, "service.R"))

PORT <- as.integer(Sys.getenv("RELIEF_PORT", "8000"))
CACHE_DIR <- Sys.getenv("RELIEF_CACHE_DIR", "/cache")
WORK_DIR <- Sys.getenv("RELIEF_WORK_DIR", "/work")
MAX_CORES <- as.integer(Sys.getenv("RELIEF_MAX_CORES", "1"))

# The fitted cost model (doc 24), measured on the host. Overridable by environment so a
# recalibration does not need an image rebuild — and so a different box can carry its own
# constants, which is the whole reason the ladder is derived rather than hardcoded.
#
# `memory_intercept_bytes` corrected 2026-08-11 from 189500000 to 620000000, after every
# render on the deployed host was OOM-killed (11 kills) regardless of quality level.
#
# Measured directly, by rendering at shrinking sizes and watching the container's peak:
#
#   output 347² from a 1157² source   peak 726 MB
#   output 347² from a  578² source   peak 679 MB
#   output  64² from a  578² source   peak 591 MB   <- essentially no work, still 591 MB
#
# That floor is loading R + rayshader -> raster -> terra -> GDAL, not rendering. It is
# also why the first timed stage always reported ~19 s: lazy package loading billed to
# whichever stage runs first, which happens to be `resize`.
#
# The old 189.5 MB intercept made the ladder offer levels that could not fit — at a 1 GiB
# cap it believed ~480 MB was available for pixels when the worker had not yet shaded
# one. A ladder that over-promises is worse than a short ladder: the user picks a level,
# waits, and gets a killed job with no error, because SIGKILL leaves nothing to report.
#
# NOT a fraction of system RAM. This is the cost of loading a fixed set of shared
# libraries; it is the same on a 4 GB box and a 64 GB one. The `safety` factor in
# usable_bytes() is the part that scales. Re-measure it per box rather than predicting
# it — that is what the recalibration path exists for.
CONSTANTS <- list(
  bytes_per_pixel = as.numeric(Sys.getenv("RELIEF_BYTES_PER_PIXEL", "596.2")),
  memory_intercept_bytes = as.numeric(Sys.getenv("RELIEF_MEMORY_INTERCEPT_BYTES", "620000000")),
  seconds_per_pixel = as.numeric(Sys.getenv("RELIEF_SECONDS_PER_PIXEL", "1.784e-05")),
  seconds_intercept = as.numeric(Sys.getenv("RELIEF_SECONDS_INTERCEPT", "0"))
)

source(file.path(this_dir, "job_queue.R"))

job_store <- relief_job_store(
  work_dir = WORK_DIR, cache_root = CACHE_DIR, r_dir = this_dir, max_cores = MAX_CORES,
  max_queue = as.integer(Sys.getenv("RELIEF_MAX_QUEUE", "4")),
  job_ttl_seconds = as.numeric(Sys.getenv("RELIEF_JOB_TTL_SECONDS", "3600"))
)

# Advance the queue on plumber's own event loop, not only when a request arrives. A
# client that submits and then disappears must not strand the finished child unreaped and
# the next job unstarted — the queue cannot depend on being watched.
PUMP_INTERVAL <- as.numeric(Sys.getenv("RELIEF_PUMP_SECONDS", "0.25"))
schedule_pump <- function() {
  later::later(function() {
    tryCatch(job_store$pump(), error = function(e) {
      write(paste("[relief] pump:", conditionMessage(e)), stderr())
    })
    schedule_pump()
  }, PUMP_INTERVAL)
}
invisible(schedule_pump())

# Kill a render rather than orphan it: an abandoned child on this box keeps eating memory
# the neighbours need.
reg.finalizer(environment(), function(e) job_store$shutdown(), onexit = TRUE)

DEPS <- relief_deps(
  job_store = job_store,
  cache_root = CACHE_DIR,
  work_dir = WORK_DIR,
  constants = CONSTANTS,
  max_cores = MAX_CORES
)

#' Apply a handler's plain result to the plumber response.
#'
#' One place converts list(status, body) into HTTP, so no handler ever needs to know that
#' plumber exists.
respond <- function(res, result) {
  res$status <- result$status
  if (!is.null(result$file)) {
    # Write the bytes onto the response and hand the response itself back. Returning the
    # raw vector instead lets the route's JSON serializer re-encode it — which is exactly
    # what happened first time round: a 213 KB PNG left as 292 KB of base64 labelled
    # application/json, with the Content-Type header set correctly and ignored.
    res$setHeader("Content-Type", result$content_type)
    res$body <- readBin(result$file, "raw", file.info(result$file)$size)
    return(res)
  }
  result$body
}

#' Pull one multipart part out as raw bytes, whatever plumber decided to parse it into.
part_raw <- function(part) {
  if (is.null(part)) return(NULL)
  if (is.raw(part)) return(part)
  if (is.list(part) && !is.null(part$value)) return(part_raw(part$value))
  NULL
}

#' Pull one multipart part out as text.
part_text <- function(part) {
  if (is.null(part)) return(NULL)
  if (is.character(part)) return(paste(part, collapse = ""))
  raw_value <- part_raw(part)
  if (!is.null(raw_value)) return(rawToChar(raw_value))
  # plumber parses an application/json part into a list before we see it.
  toJSON(part, auto_unbox = TRUE)
}

pr() |>
  # Unboxed, or every scalar ships as a one-element array — {"status":["ok"]} — and the
  # TypeScript client has to unwrap each one. R's NA must also cross the wire as null
  # rather than the string "NA": probe_memory() reports NA for limit_bytes whenever no
  # cgroup limit is set, which is the normal case until Wave 4 sets one.
  pr_set_serializer(serializer_unboxed_json(na = "null")) |>
  pr_get("/health", function(res) respond(res, handle_health())) |>
  pr_get("/capabilities", function(req, res) {
    respond(res, handle_capabilities(req$argsQuery, DEPS))
  }) |>
  pr_post("/render", function(req, res) {
    respond(res, handle_render(list(
      heightmap = part_raw(req$body$heightmap),
      meta = part_text(req$body$meta),
      params = part_text(req$body$params)
    ), DEPS))
  }, parsers = c("multi", "octet")) |>
  pr_get("/jobs/<id>", function(id, res) respond(res, handle_job(id, DEPS))) |>
  pr_get("/jobs/<id>/result", function(id, res) respond(res, handle_result(id, DEPS))) |>
  pr_get("/results/<key>", function(key, res) {
    respond(res, handle_result_by_key(key, DEPS))
  }) |>
  pr_set_docs(FALSE) |>
  # 0.0.0.0 inside a container that publishes no host port: reachable on the internal
  # docker network only. Wave 4 must never add a ports: mapping for this service.
  pr_run(host = "0.0.0.0", port = PORT)
