# The relief service HTTP surface (doc 27).
#
# Every handler here is a plain function: parsed input in, list(status, body) out. No
# plumber request or response object appears anywhere in this file. That is what lets the
# whole API contract be tested with Rscript and no server, and it keeps serve.R — the
# transport shell — small enough to read in one sitting.
#
# This file is the routing and validation layer only. The queue is doc 28, injected as
# `job_store`, so the surface can be exercised in full without a worker.

suppressPackageStartupMessages({
  library(jsonlite)
})

#' Where this file's siblings live, whether it was sourced or run.
relief_r_dir <- function() {
  for (i in seq_len(sys.nframe())) {
    of <- sys.frame(i)$ofile
    if (!is.null(of)) return(dirname(normalizePath(of)))
  }
  flag <- grep("^--file=", commandArgs(FALSE), value = TRUE)
  if (length(flag) > 0) return(dirname(normalizePath(sub("^--file=", "", flag[1]))))
  getwd()
}

local({
  d <- relief_r_dir()
  for (f in c("relief.R", "cache.R", "fit_cost_model.R", "memory.R",
              "service_validate.R")) {
    source(file.path(d, f))
  }
})

`%||%` <- function(a, b) if (is.null(a)) b else a

RELIEF_ID_PATTERN <- "^[0-9a-f]{32}$"
RELIEF_KEY_PATTERN <- "^[0-9a-f]{64}$"
# 256 is below any real WebGL limit (the spec floor is 2048), so clamping up cannot
# exceed a genuine client's capability; 32768 is above every current GPU.
TEXTURE_PX_MIN <- 256
TEXTURE_PX_MAX <- 32768
TEXTURE_PX_DEFAULT <- 4096
UPLOAD_BYTES_DEFAULT <- 64 * 1024^2
MAX_CORES_DEFAULT <- 1
JOB_VIEW_FIELDS <- c("job_id", "state", "stage", "stages_done", "error",
                     "queued_at", "started_at", "finished_at", "cache_key")

# --- responses -----------------------------------------------------------------------

ok_response <- function(status, body) list(status = status, body = body)

#' A failure the client may see, and a log line the operator may see.
#'
#' The two are deliberately the same text here because every call site already passes a
#' sanitised message — no path, no environment, no R traceback. Anything richer belongs
#' in the stderr line, never in `message`.
fail_response <- function(status, code, message, detail = NULL) {
  log_line <- sprintf("[relief] %d %s: %s", status, code, detail %||% message)
  write(log_line, stderr())
  list(status = status, body = list(error = code, message = message))
}

valid_job_id <- function(id) {
  is.character(id) && length(id) == 1 && grepl(RELIEF_ID_PATTERN, id)
}

new_job_id <- function() {
  paste(sprintf("%02x", sample.int(256, 16, replace = TRUE) - 1L), collapse = "")
}

# --- health ----------------------------------------------------------------------------

#' Load rayshader and say so. The container's HEALTHCHECK curls this.
handle_health <- function() {
  version <- tryCatch({
    suppressPackageStartupMessages(library(rayshader))
    as.character(utils::packageVersion("rayshader"))
  }, error = function(e) NULL)

  if (is.null(version)) {
    return(fail_response(503, "unhealthy", "the renderer library failed to load"))
  }
  ok_response(200, list(status = "ok", rayshader = version))
}

# --- capabilities ------------------------------------------------------------------------

#' What this box will offer, measured now rather than at boot.
#'
#' Memory is probed per request because the box is shared: a ladder computed at container
#' start would still be quoting the headroom the neighbours had an hour ago.
handle_capabilities <- function(query, deps) {
  max_texture <- clamp_query(query$max_texture_px, TEXTURE_PX_MIN, TEXTURE_PX_MAX,
                             TEXTURE_PX_DEFAULT)
  source_px <- clamp_query(query$source_pixels, 1, 1e9, Inf)
  usable <- deps$usable_bytes_fn()

  ladder <- tryCatch(
    derive_ladder(
      usable_bytes = usable,
      bytes_per_pixel = deps$constants$bytes_per_pixel,
      source_pixels = source_px,
      memory_intercept_bytes = deps$constants$memory_intercept_bytes,
      max_texture_px = max_texture,
      seconds_per_pixel = deps$constants$seconds_per_pixel,
      seconds_intercept = deps$constants$seconds_intercept
    ),
    error = function(e) e
  )
  if (inherits(ladder, "error")) {
    return(fail_response(503, "no_capacity", conditionMessage(ladder)))
  }

  memory <- deps$memory_info_fn()
  ok_response(200, list(
    memory = list(usable_bytes = usable, source = memory$source,
                  limit_bytes = memory$limit_bytes),
    bound_by = ladder$bound_by,
    default_level = ladder$default_level,
    levels = lapply(ladder$levels, function(l) {
      list(max_edge = l$max_edge, pixels = l$pixels,
           estimated_seconds = l$estimated_seconds)
    }),
    constants = ladder$constants,
    # The durations come from a fitted model, not from this render. Saying so on the wire
    # keeps a UI from presenting them as a countdown.
    estimates_are_predictions = TRUE
  ))
}

# --- render --------------------------------------------------------------------------------

#' Accept a render, or explain why not — always without shading anything.
handle_render <- function(upload, deps) {
  bytes <- upload$heightmap %||% raw(0)
  if (length(bytes) == 0) {
    return(fail_response(400, "invalid_heightmap", "no heightmap in the request"))
  }
  if (length(bytes) > deps$max_upload_bytes) {
    return(fail_response(400, "upload_too_large",
                         sprintf("heightmap is %d bytes; the limit is %d",
                                 length(bytes), deps$max_upload_bytes)))
  }

  meta <- parse_meta(upload$meta)
  if (!is.null(meta$status)) return(meta)
  params <- parse_params(upload$params, deps$max_cores)
  if (!is.null(params$status)) return(params)

  id <- new_job_id()
  heightmap_path <- file.path(deps$work_dir, paste0(id, ".png"))
  meta_path <- file.path(deps$work_dir, paste0(id, ".json"))
  writeBin(bytes, heightmap_path)

  checked <- check_heightmap(heightmap_path, meta)
  if (!is.null(checked)) {
    unlink(heightmap_path)
    return(checked)
  }
  too_big <- check_max_edge(params, meta, deps)
  if (!is.null(too_big)) {
    unlink(heightmap_path)
    return(too_big)
  }

  key <- cache_key(heightmap_path, meta, params)
  if (!is.null(cache_get(deps$cache_root, key))) {
    unlink(heightmap_path)
    return(ok_response(200, list(state = "done", cache_key = key, cached = TRUE)))
  }

  write(toJSON(meta, auto_unbox = TRUE), meta_path)
  job_id <- deps$job_store$enqueue(list(
    job_id = id, heightmap_path = heightmap_path, meta_path = meta_path,
    meta = meta, params = params, cache_key = key
  ))
  if (is.null(job_id)) {
    unlink(c(heightmap_path, meta_path))
    return(fail_response(503, "queue_full", "the renderer is busy; retry shortly"))
  }
  ok_response(202, list(job_id = job_id, state = "queued", cache_key = key))
}

# --- jobs and results -------------------------------------------------------------------------

job_view <- function(job) job[intersect(JOB_VIEW_FIELDS, names(job))]

#' Look a job up, or return the failure that explains why not.
resolve_job <- function(id, deps) {
  if (!valid_job_id(id)) {
    return(fail_response(400, "invalid_job_id", "a job id is 32 hexadecimal characters"))
  }
  job <- deps$job_store$get(id)
  if (is.null(job)) return(fail_response(404, "unknown_job", "no such job"))
  job
}

handle_job <- function(id, deps) {
  job <- resolve_job(id, deps)
  if (!is.null(job$status)) return(job)
  ok_response(200, job_view(job))
}

#' The PNG for a cache key, with no job involved.
#'
#' POST /render answers a cache hit with {cached: true, cache_key} and creates no job —
#' so without this there is no way to collect those bytes. Found by writing doc 29's
#' client test before the client existed.
handle_result_by_key <- function(key, deps) {
  if (!is.character(key) || length(key) != 1 || !grepl(RELIEF_KEY_PATTERN, key)) {
    return(fail_response(400, "invalid_cache_key",
                         "a cache key is 64 hexadecimal characters"))
  }
  path <- cache_get(deps$cache_root, key)
  if (is.null(path)) {
    return(fail_response(404, "unknown_result", "no rendered image for that key"))
  }
  list(status = 200, content_type = "image/png", file = path)
}

handle_result <- function(id, deps) {
  job <- resolve_job(id, deps)
  if (!is.null(job$status)) return(job)

  if (!identical(job$state, "done")) {
    # 409 rather than 404: a running job exists, and a client polling it must be able to
    # tell "not yet" from "never was".
    return(fail_response(409, "not_ready", sprintf("the job is %s", job$state)))
  }
  path <- cache_get(deps$cache_root, job$cache_key)
  if (is.null(path)) {
    return(fail_response(410, "result_evicted",
                         "the rendered image is no longer cached; request it again"))
  }
  list(status = 200, content_type = "image/png", file = path)
}

# --- wiring -------------------------------------------------------------------------------------

#' Everything the handlers need, supplied from outside so tests can substitute any of it.
relief_deps <- function(job_store, cache_root, work_dir, constants,
                        usable_bytes_fn = function() usable_bytes(probe_memory()),
                        memory_info_fn = function() {
                          p <- probe_memory()
                          list(source = p$source, limit_bytes = p$limit_bytes)
                        },
                        max_upload_bytes = UPLOAD_BYTES_DEFAULT,
                        max_cores = MAX_CORES_DEFAULT) {
  dir.create(work_dir, recursive = TRUE, showWarnings = FALSE)
  list(
    job_store = job_store, cache_root = cache_root, work_dir = work_dir,
    constants = constants, usable_bytes_fn = usable_bytes_fn,
    memory_info_fn = memory_info_fn, max_upload_bytes = max_upload_bytes,
    max_cores = max_cores
  )
}
