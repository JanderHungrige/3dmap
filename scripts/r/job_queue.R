# The render job queue (doc 28).
#
# One render at a time, in a process that is not the one answering HTTP. plumber serves on
# a single R thread; a render invoked there blocks every poll for minutes and a client
# cannot tell a working renderer from a hung one.
#
# State advances in pump(), which is part of the interface rather than hidden inside the
# timer. That is what lets the whole queue be tested by calling it, with no event loop and
# no real renders.

suppressPackageStartupMessages({
  library(jsonlite)
})

local({
  dir_of <- NULL
  for (i in seq_len(sys.nframe())) {
    of <- sys.frame(i)$ofile
    if (!is.null(of)) { dir_of <- dirname(normalizePath(of)); break }
  }
  if (is.null(dir_of)) {
    flag <- grep("^--file=", commandArgs(FALSE), value = TRUE)
    dir_of <- if (length(flag) > 0) {
      dirname(normalizePath(sub("^--file=", "", flag[1])))
    } else getwd()
  }
  source(file.path(dir_of, "cache.R"))
})

`%||%` <- function(a, b) if (is.null(a)) b else a

QUEUE_MAX_PENDING <- 4
QUEUE_JOB_TTL <- 3600
QUEUE_PROGRESS_SUFFIX <- ".progress.json"
QUEUE_OUTPUT_SUFFIX <- ".out.png"
TERMINAL_STATES <- c("done", "failed")

progress_path_for <- function(work_dir, id) {
  file.path(work_dir, paste0(id, QUEUE_PROGRESS_SUFFIX))
}
out_path_for <- function(work_dir, id) {
  file.path(work_dir, paste0(id, QUEUE_OUTPUT_SUFFIX))
}

#' The child's last stage marker, or NULL if there isn't a readable one.
read_progress <- function(path) {
  if (!file.exists(path)) return(NULL)
  tryCatch(fromJSON(path, simplifyVector = TRUE), error = function(e) NULL)
}

#' Turn a dead child's stderr into something a client may see.
#'
#' Absolute paths are the thing to strip: they are the only part of an R error that says
#' anything about the inside of the container.
sanitise_error <- function(text) {
  joined <- paste(text %||% character(0), collapse = "\n")
  lines <- utils::tail(strsplit(joined, "\n", fixed = TRUE)[[1]], 5)
  message <- paste(lines[nzchar(lines)], collapse = " | ")
  message <- gsub("(/[A-Za-z0-9._-]+)+", "<path>", message)
  message <- trimws(substr(message, 1, 400))
  if (nzchar(message)) message else "the render failed"
}

# --- the worker ------------------------------------------------------------------------

#' Start a render in a background R process.
#'
#' callr rather than future (not in the image) or a detached Rscript (no process handle,
#' so exit status and liveness would have to be reinvented on disk). `supervise = TRUE`
#' so a render cannot outlive the service and keep eating a shared box's memory.
launch_callr_worker <- function(request, out_path, progress_path, r_dir) {
  callr::r_bg(
    func = function(r_dir, heightmap_path, meta_path, out_path, params, progress_path) {
      source(file.path(r_dir, "render_worker.R"))
      render_job_worker(r_dir, heightmap_path, meta_path, out_path, params, progress_path)
    },
    args = list(
      r_dir = r_dir, heightmap_path = request$heightmap_path,
      meta_path = request$meta_path, out_path = out_path,
      params = request$params, progress_path = progress_path
    ),
    supervise = TRUE
  )
}

# --- state transitions -------------------------------------------------------------------

#' Commit or fail the running job, once its process has exited.
#'
#' The parent commits, never the child: cache_put runs here, after a clean exit has been
#' observed, so a killed render publishes nothing.
finish_current <- function(state, work_dir, cache_root) {
  current <- state$current
  if (is.null(current)) return(invisible(NULL))
  if (isTRUE(tryCatch(current$handle$is_alive(), error = function(e) FALSE))) {
    return(invisible(NULL))
  }

  job <- state$jobs[[current$id]]
  status <- tryCatch(current$handle$get_exit_status(), error = function(e) NA)
  output <- out_path_for(work_dir, current$id)
  produced <- file.exists(output) && file.info(output)$size > 0

  if (identical(as.integer(status)[1], 0L) && produced) {
    cache_put(cache_root, job$cache_key, output)
    job$state <- "done"
    job$stage <- NULL
  } else {
    # Either a non-zero exit, or a clean exit that produced nothing — both are failures,
    # and an OOM kill is the first kind with no R error and no traceback to go with it.
    job$state <- "failed"
    job$error <- sanitise_error(tryCatch(current$handle$read_error(), error = function(e) ""))
  }
  job$finished_at <- as.numeric(Sys.time())
  state$jobs[[current$id]] <- job
  state$current <- NULL
  invisible(NULL)
}

#' Start the next pending job, if the single slot is free.
start_next <- function(state, work_dir, r_dir, launch_worker) {
  if (!is.null(state$current) || length(state$pending) == 0) return(invisible(NULL))

  id <- state$pending[1]
  state$pending <- state$pending[-1]
  job <- state$jobs[[id]]

  handle <- tryCatch(
    launch_worker(job$request, out_path_for(work_dir, id),
                  progress_path_for(work_dir, id), r_dir),
    error = function(e) e
  )
  if (inherits(handle, "error")) {
    job$state <- "failed"
    job$error <- sanitise_error(conditionMessage(handle))
    job$finished_at <- as.numeric(Sys.time())
    state$jobs[[id]] <- job
    return(invisible(NULL))
  }

  job$state <- "running"
  job$started_at <- as.numeric(Sys.time())
  state$jobs[[id]] <- job
  state$current <- list(id = id, handle = handle)
  invisible(NULL)
}

#' Drop terminal job records and their scratch, past the TTL.
#'
#' The PNG is untouched — it lives in the cache, and a job record is not where results
#' live.
reap_terminal <- function(state, work_dir, ttl) {
  now <- as.numeric(Sys.time())
  for (id in names(state$jobs)) {
    job <- state$jobs[[id]]
    if (!job$state %in% TERMINAL_STATES) next
    if (is.null(job$finished_at) || (now - job$finished_at) <= ttl) next
    unlink(c(job$request$heightmap_path, job$request$meta_path,
             out_path_for(work_dir, id), progress_path_for(work_dir, id)))
    state$jobs[[id]] <- NULL
  }
  invisible(NULL)
}

#' A job record with whatever the child has most recently reported folded in.
job_with_progress <- function(state, work_dir, id) {
  job <- state$jobs[[id]]
  if (is.null(job) || !identical(job$state, "running")) return(job)

  progress <- read_progress(progress_path_for(work_dir, id))
  if (is.null(progress)) return(job)
  job$stage <- progress$stage
  # Absent rather than zero: a stage that has not started has no duration to report.
  if (!is.null(progress$done)) job$stages_done <- as.list(progress$done)
  job
}

# --- the store ------------------------------------------------------------------------------

#' The job store doc 27 injects into its handlers.
#'
#' @param launch_worker swapped for a fake in tests, so the queue's state machine can be
#'   exercised without starting an R process or shading anything.
relief_job_store <- function(work_dir, cache_root, r_dir,
                             max_queue = QUEUE_MAX_PENDING,
                             job_ttl_seconds = QUEUE_JOB_TTL,
                             max_cores = 1,
                             launch_worker = launch_callr_worker) {
  dir.create(work_dir, recursive = TRUE, showWarnings = FALSE)

  state <- new.env(parent = emptyenv())
  state$jobs <- list()
  state$pending <- character(0)
  state$current <- NULL

  pump <- function() {
    reap_terminal(state, work_dir, job_ttl_seconds)
    finish_current(state, work_dir, cache_root)
    start_next(state, work_dir, r_dir, launch_worker)
    invisible(NULL)
  }

  enqueue <- function(request) {
    pump()
    if (length(state$pending) >= max_queue) return(NULL)

    id <- request$job_id
    state$jobs[[id]] <- list(
      job_id = id, state = "queued", cache_key = request$cache_key,
      request = request, queued_at = as.numeric(Sys.time()),
      started_at = 0, finished_at = 0
    )
    state$pending <- c(state$pending, id)
    pump()
    id
  }

  get <- function(id) {
    pump()
    job_with_progress(state, work_dir, id)
  }

  #' Kill a render rather than orphan it when the service goes down.
  shutdown <- function() {
    if (!is.null(state$current)) {
      try(state$current$handle$kill(), silent = TRUE)
      state$current <- NULL
    }
    invisible(NULL)
  }

  list(enqueue = enqueue, get = get, pump = pump, shutdown = shutdown)
}
