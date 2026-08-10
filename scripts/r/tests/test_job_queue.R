# Tests for the render job queue (doc 28).
#
#   RGL_USE_NULL=TRUE Rscript scripts/r/tests/test_job_queue.R
#
# The queue is driven by pump(), which is part of the store's interface precisely so this
# suite can advance it deterministically with no event loop and no real renders. The
# worker is substituted for a fake in almost every test; queue_smoke.sh runs the real one.

suppressPackageStartupMessages({
  library(testthat)
  library(jsonlite)
})

this_file <- sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value = TRUE)[1])
this_dir <- dirname(normalizePath(this_file))
source(file.path(this_dir, "..", "job_queue.R"))

# --- fixtures ------------------------------------------------------------------------------

with_dirs <- function(code) {
  root <- file.path(tempdir(), paste0("queue-", sample.int(1e9, 1)))
  work <- file.path(root, "work")
  cache <- file.path(root, "cache")
  dir.create(work, recursive = TRUE)
  on.exit(unlink(root, recursive = TRUE), add = TRUE)
  code(work, cache)
}

#' A request shaped like the one doc 27 builds, with a real file to "render".
fake_request <- function(work, id = NULL, key = NULL) {
  id <- id %||% paste(sprintf("%02x", sample.int(256, 16, TRUE) - 1L), collapse = "")
  key <- key %||% paste(rep(substr(id, 1, 1), 64), collapse = "")
  heightmap <- file.path(work, paste0(id, ".png"))
  meta <- file.path(work, paste0(id, ".json"))
  writeBin(as.raw(1:32), heightmap)
  write("{}", meta)
  list(job_id = id, heightmap_path = heightmap, meta_path = meta,
       meta = list(width = 8, height = 4), params = list(max_edge = 0), cache_key = key)
}

#' A worker launcher that reports whatever the test wants, without starting R.
#'
#' Matches the shape of callr::r_bg's handle closely enough for the store: is_alive(),
#' get_exit_status(), read_error(), kill().
fake_worker <- function(exit_status = 0, write_output = TRUE, stderr_text = "") {
  function(request, out_path, progress_path, r_dir) {
    if (write_output) writeBin(as.raw(1:64), out_path)
    alive <- new.env(parent = emptyenv())
    alive$calls <- 0
    list(
      is_alive = function() {
        alive$calls <- alive$calls + 1
        alive$calls <= 1   # alive on the first check, finished on the second
      },
      get_exit_status = function() exit_status,
      read_error = function() stderr_text,
      kill = function() invisible(NULL)
    )
  }
}

new_store <- function(work, cache, ..., worker = fake_worker()) {
  relief_job_store(work_dir = work, cache_root = cache, r_dir = this_dir,
                   launch_worker = worker, ...)
}

`%||%` <- function(a, b) if (is.null(a)) b else a

# --- accepting work ---------------------------------------------------------------------------

test_that("an enqueued job gets its id back and starts out queued or running", {
  with_dirs(function(work, cache) {
    store <- new_store(work, cache)
    req <- fake_request(work)

    id <- store$enqueue(req)

    expect_equal(id, req$job_id)
    expect_true(store$get(id)$state %in% c("queued", "running"))
  })
})

test_that("the first job starts immediately rather than waiting for a pump", {
  with_dirs(function(work, cache) {
    store <- new_store(work, cache)
    id <- store$enqueue(fake_request(work))

    expect_equal(store$get(id)$started_at > 0, TRUE)
  })
})

test_that("a bounded queue refuses work instead of accepting it forever", {
  with_dirs(function(work, cache) {
    # Never finishes, so the slot stays occupied and the queue fills.
    busy <- function(request, out_path, progress_path, r_dir) {
      list(is_alive = function() TRUE, get_exit_status = function() NA,
           read_error = function() "", kill = function() invisible(NULL))
    }
    store <- new_store(work, cache, max_queue = 2, worker = busy)

    accepted <- vapply(1:5, function(i) {
      !is.null(store$enqueue(fake_request(work)))
    }, logical(1))

    # One running plus two waiting; the rest are refused.
    expect_equal(sum(accepted), 3)
    expect_false(accepted[4])
    expect_false(accepted[5])
  })
})

# --- concurrency 1 -------------------------------------------------------------------------------

test_that("only one render process exists at a time, however many are submitted", {
  with_dirs(function(work, cache) {
    started <- new.env(parent = emptyenv())
    started$live <- 0
    started$peak <- 0
    counting <- function(request, out_path, progress_path, r_dir) {
      started$live <- started$live + 1
      started$peak <- max(started$peak, started$live)
      writeBin(as.raw(1:8), out_path)
      checks <- new.env(parent = emptyenv()); checks$n <- 0
      list(
        is_alive = function() {
          checks$n <- checks$n + 1
          if (checks$n > 1) { started$live <- started$live - 1; FALSE } else TRUE
        },
        get_exit_status = function() 0,
        read_error = function() "", kill = function() invisible(NULL)
      )
    }
    store <- new_store(work, cache, max_queue = 10, worker = counting)

    ids <- vapply(1:3, function(i) store$enqueue(fake_request(work)), character(1))
    for (i in 1:10) store$pump()

    expect_equal(started$peak, 1)
    expect_true(all(vapply(ids, function(id) store$get(id)$state, character(1)) == "done"))
  })
})

test_that("jobs run in the order they were submitted", {
  with_dirs(function(work, cache) {
    order_seen <- new.env(parent = emptyenv()); order_seen$ids <- character(0)
    recording <- function(request, out_path, progress_path, r_dir) {
      order_seen$ids <- c(order_seen$ids, request$job_id)
      writeBin(as.raw(1:8), out_path)
      n <- new.env(parent = emptyenv()); n$c <- 0
      list(is_alive = function() { n$c <- n$c + 1; n$c <= 1 },
           get_exit_status = function() 0, read_error = function() "",
           kill = function() invisible(NULL))
    }
    store <- new_store(work, cache, max_queue = 10, worker = recording)

    ids <- vapply(1:3, function(i) store$enqueue(fake_request(work)), character(1))
    for (i in 1:10) store$pump()

    expect_equal(order_seen$ids, ids)
  })
})

# --- the pump is not request-driven -----------------------------------------------------------------

test_that("a queued job starts even when nobody ever polls", {
  with_dirs(function(work, cache) {
    store <- new_store(work, cache, max_queue = 10)
    first <- store$enqueue(fake_request(work))
    second <- store$enqueue(fake_request(work))

    # No get() anywhere — only the timer's pump. A client that submits and vanishes must
    # not strand the queue.
    for (i in 1:10) store$pump()

    expect_equal(store$get(first)$state, "done")
    expect_equal(store$get(second)$state, "done")
  })
})

# --- completion -----------------------------------------------------------------------------------

test_that("a clean exit commits the png to the cache and marks the job done", {
  with_dirs(function(work, cache) {
    store <- new_store(work, cache)
    id <- store$enqueue(fake_request(work))
    key <- store$get(id)$cache_key
    for (i in 1:3) store$pump()

    job <- store$get(id)
    expect_equal(job$state, "done")
    expect_gt(job$finished_at, 0)
    expect_false(is.null(cache_get(cache, key)))
  })
})

test_that("the parent commits the result — a child that dies mid-write publishes nothing", {
  with_dirs(function(work, cache) {
    # Non-zero exit, and an output file that exists but is a partial write.
    store <- new_store(work, cache, worker = fake_worker(exit_status = 137, stderr_text = "Killed"))
    id <- store$enqueue(fake_request(work))
    key <- store$get(id)$cache_key
    for (i in 1:3) store$pump()

    expect_equal(store$get(id)$state, "failed")
    expect_null(cache_get(cache, key))
  })
})

test_that("an OOM-killed child becomes a failed job carrying why", {
  with_dirs(function(work, cache) {
    store <- new_store(work, cache,
                       worker = fake_worker(exit_status = 137, write_output = FALSE,
                                            stderr_text = "cannot allocate vector of size 1.2 Gb"))
    id <- store$enqueue(fake_request(work))
    for (i in 1:3) store$pump()

    job <- store$get(id)
    expect_equal(job$state, "failed")
    expect_match(job$error, "cannot allocate")
  })
})

test_that("a clean exit that produced no png is still a failure", {
  with_dirs(function(work, cache) {
    store <- new_store(work, cache, worker = fake_worker(exit_status = 0, write_output = FALSE))
    id <- store$enqueue(fake_request(work))
    for (i in 1:3) store$pump()

    expect_equal(store$get(id)$state, "failed")
  })
})

test_that("a failure message carries no absolute paths", {
  with_dirs(function(work, cache) {
    store <- new_store(work, cache, worker = fake_worker(
      exit_status = 1, write_output = FALSE,
      stderr_text = "Error in /app/r/relief.R:82 : could not open /work/abc.png"))
    id <- store$enqueue(fake_request(work))
    for (i in 1:3) store$pump()

    expect_false(grepl("/app|/work|/cache", store$get(id)$error))
  })
})

# --- progress -----------------------------------------------------------------------------------------

test_that("the stage a render is in is read from what the child reported", {
  with_dirs(function(work, cache) {
    reporting <- function(request, out_path, progress_path, r_dir) {
      write(toJSON(list(stage = "ray_shade",
                        done = list(resize = 0.3, sphere_shade = 1.2)),
                   auto_unbox = TRUE), progress_path)
      list(is_alive = function() TRUE, get_exit_status = function() NA,
           read_error = function() "", kill = function() invisible(NULL))
    }
    store <- new_store(work, cache, worker = reporting)
    id <- store$enqueue(fake_request(work))

    job <- store$get(id)
    expect_equal(job$state, "running")
    expect_equal(job$stage, "ray_shade")
    expect_equal(job$stages_done$sphere_shade, 1.2)
  })
})

test_that("a stage that has not started is absent, never reported as zero", {
  with_dirs(function(work, cache) {
    partial <- function(request, out_path, progress_path, r_dir) {
      write(toJSON(list(stage = "sphere_shade", done = list(resize = 0.3)),
                   auto_unbox = TRUE), progress_path)
      list(is_alive = function() TRUE, get_exit_status = function() NA,
           read_error = function() "", kill = function() invisible(NULL))
    }
    store <- new_store(work, cache, worker = partial)
    id <- store$enqueue(fake_request(work))

    expect_null(store$get(id)$stages_done$ambient_shade)
    expect_equal(store$get(id)$stages_done$resize, 0.3)
  })
})

test_that("a half-written progress file is ignored rather than crashing the poll", {
  with_dirs(function(work, cache) {
    truncated <- function(request, out_path, progress_path, r_dir) {
      write('{"stage": "ray_sha', progress_path)
      list(is_alive = function() TRUE, get_exit_status = function() NA,
           read_error = function() "", kill = function() invisible(NULL))
    }
    store <- new_store(work, cache, worker = truncated)
    id <- store$enqueue(fake_request(work))

    job <- store$get(id)
    expect_equal(job$state, "running")
    expect_null(job$stage)
  })
})

# --- reaping ------------------------------------------------------------------------------------------

test_that("terminal jobs and their scratch files are reaped after the ttl", {
  with_dirs(function(work, cache) {
    store <- new_store(work, cache, job_ttl_seconds = 0.02)
    req <- fake_request(work)
    id <- store$enqueue(req)
    for (i in 1:3) store$pump()
    expect_equal(store$get(id)$state, "done")

    Sys.sleep(0.05)
    store$pump()

    expect_null(store$get(id))
    expect_false(file.exists(req$heightmap_path))
    expect_false(file.exists(req$meta_path))
  })
})

test_that("reaping a job does not delete its rendered png", {
  with_dirs(function(work, cache) {
    store <- new_store(work, cache, job_ttl_seconds = 0.02)
    id <- store$enqueue(fake_request(work))
    key <- store$get(id)$cache_key
    for (i in 1:3) store$pump()
    Sys.sleep(0.05)
    store$pump()

    # The job record is not where results live.
    expect_null(store$get(id))
    expect_false(is.null(cache_get(cache, key)))
  })
})

test_that("a running job is never reaped, however long it runs", {
  with_dirs(function(work, cache) {
    busy <- function(request, out_path, progress_path, r_dir) {
      list(is_alive = function() TRUE, get_exit_status = function() NA,
           read_error = function() "", kill = function() invisible(NULL))
    }
    store <- new_store(work, cache, job_ttl_seconds = 0.02, worker = busy)
    id <- store$enqueue(fake_request(work))

    Sys.sleep(0.05)
    for (i in 1:5) store$pump()

    expect_equal(store$get(id)$state, "running")
  })
})

# --- the doc 27 interface -----------------------------------------------------------------------------------

test_that("the store satisfies the interface doc 27 injects", {
  with_dirs(function(work, cache) {
    store <- new_store(work, cache)

    expect_true(all(c("enqueue", "get", "pump") %in% names(store)))
    expect_true(all(vapply(store[c("enqueue", "get", "pump")], is.function, logical(1))))
    expect_null(store$get("ffffffffffffffffffffffffffffffff"))
  })
})

cat("\njob_queue.R: all tests passed\n")
