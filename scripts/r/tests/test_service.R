# Tests for the relief service HTTP surface (doc 27).
#
#   RGL_USE_NULL=TRUE Rscript scripts/r/tests/test_service.R
#
# Every handler is a plain function returning list(status, body) — no plumber request or
# response object anywhere — so the whole API contract is exercised here without starting
# a server. service_smoke.sh then proves the same contract over real HTTP in the
# container, which is a handful of curl calls rather than the only way to test anything.

suppressPackageStartupMessages({
  library(testthat)
  library(png)
  library(jsonlite)
})

this_file <- sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value = TRUE)[1])
this_dir <- dirname(normalizePath(this_file))
source(file.path(this_dir, "..", "service.R"))

tmp <- tempdir()

# --- fixtures ---------------------------------------------------------------------------

#' A heightmap in the doc 20 wire format: hi byte in R, lo byte in G.
heightmap_bytes <- function(width = 32, height = 24, seed = 1) {
  set.seed(seed)
  img <- array(0, dim = c(height, width, 4))
  img[, , 1] <- matrix(runif(width * height, 0, 0.4), height, width) # hi
  img[, , 2] <- matrix(runif(width * height, 0, 1), height, width)   # lo
  img[, , 4] <- 1
  path <- file.path(tmp, sprintf("fixture-%d-%d-%d.png", width, height, seed))
  png::writePNG(img, path)
  readBin(path, "raw", file.info(path)$size)
}

meta_json <- function(width = 32, height = 24, ...) {
  base <- list(
    width = width, height = height, minElevation = 12.5,
    scale = 0.0125, metersPerPixel = 9.55, renderVersion = "svc-test-1"
  )
  toJSON(utils::modifyList(base, list(...)), auto_unbox = TRUE)
}

#' A job store that records what it was given, so the router can be tested alone.
fake_store <- function(jobs = list(), accept = TRUE) {
  enqueued <- new.env(parent = emptyenv())
  enqueued$last <- NULL
  list(
    enqueue = function(request) {
      enqueued$last <- request
      if (!accept) return(NULL)
      strrep("a", 32)
    },
    get = function(id) jobs[[id]],
    last_enqueued = function() enqueued$last
  )
}

test_constants <- list(
  bytes_per_pixel = 596.2, memory_intercept_bytes = 189.5e6,
  seconds_per_pixel = 1.784e-05, seconds_intercept = 0.5
)

#' Deps with a generous memory budget unless a test says otherwise.
test_deps <- function(store = fake_store(), usable = 1.05e9, cache_root = NULL) {
  relief_deps(
    job_store = store,
    cache_root = cache_root %||% file.path(tmp, paste0("cache-", sample.int(1e9, 1))),
    work_dir = file.path(tmp, "work"),
    constants = test_constants,
    usable_bytes_fn = function() usable,
    memory_info_fn = function() list(source = "cgroup-v2", limit_bytes = 1.5e9)
  )
}

# --- health -------------------------------------------------------------------------------

test_that("health reports that rayshader actually loads", {
  res <- handle_health()

  expect_equal(res$status, 200)
  expect_equal(res$body$status, "ok")
  expect_match(res$body$rayshader, "^[0-9]")
})

# --- capabilities ---------------------------------------------------------------------------

test_that("capabilities reports measured memory and five levels", {
  res <- handle_capabilities(list(source_pixels = "50000000"), test_deps())

  expect_equal(res$status, 200)
  expect_equal(res$body$memory$source, "cgroup-v2")
  expect_equal(res$body$memory$usable_bytes, 1.05e9)
  expect_equal(res$body$bound_by, "memory")
  expect_equal(res$body$default_level, "high")
  expect_setequal(names(res$body$levels), c("low", "mid", "high", "very_high", "crazy"))
  expect_gt(res$body$levels$high$max_edge, 0)
})

test_that("capabilities labels its durations as predictions and carries the constants", {
  res <- handle_capabilities(list(), test_deps())

  expect_true(res$body$estimates_are_predictions)
  expect_equal(res$body$constants$bytes_per_pixel, 596.2)
  expect_equal(res$body$constants$seconds_per_pixel, 1.784e-05)
  expect_gt(res$body$levels$crazy$estimated_seconds,
            res$body$levels$low$estimated_seconds)
})

test_that("the client's texture limit is honoured when it is the binding constraint", {
  res <- handle_capabilities(
    list(max_texture_px = "512", source_pixels = "50000000"),
    test_deps(usable = 64e9)
  )

  expect_equal(res$body$bound_by, "texture")
  expect_equal(res$body$levels$crazy$max_edge, 512)
})

test_that("a hostile texture limit is clamped rather than believed", {
  for (hostile in c("999999999", "-1", "not-a-number", "Inf")) {
    res <- handle_capabilities(
      list(max_texture_px = hostile, source_pixels = "50000000"), test_deps()
    )
    expect_equal(res$status, 200, info = hostile)
    # Memory still binds; the client cannot argue its way past the box's own limit.
    expect_equal(res$body$bound_by, "memory", info = hostile)
  }
})

test_that("a box with no shading budget says so instead of offering a ladder", {
  res <- handle_capabilities(list(), test_deps(usable = 100e6))

  expect_equal(res$status, 503)
  expect_equal(res$body$error, "no_capacity")
  expect_match(res$body$message, "no memory left to shade")
})

# --- render: validation before enqueue ----------------------------------------------------

test_that("a valid upload is enqueued and answered with a job id", {
  store <- fake_store()
  res <- handle_render(
    list(heightmap = heightmap_bytes(), meta = meta_json(), params = NULL),
    test_deps(store)
  )

  expect_equal(res$status, 202)
  expect_match(res$body$job_id, "^[0-9a-f]{32}$")
  expect_equal(res$body$state, "queued")
  expect_match(res$body$cache_key, "^[0-9a-f]{64}$")
})

test_that("the enqueued request carries a heightmap path the worker can actually read", {
  store <- fake_store()
  handle_render(
    list(heightmap = heightmap_bytes(), meta = meta_json(), params = NULL),
    test_deps(store)
  )
  req <- store$last_enqueued()

  expect_true(file.exists(req$heightmap_path))
  expect_true(file.exists(req$meta_path))
  expect_equal(req$meta$metersPerPixel, 9.55)
  expect_equal(req$params$texture, "imhof1")
})

test_that("a malformed sidecar is rejected before any job exists", {
  store <- fake_store()
  res <- handle_render(
    list(heightmap = heightmap_bytes(), meta = '{"width":32}', params = NULL),
    test_deps(store)
  )

  expect_equal(res$status, 400)
  expect_equal(res$body$error, "invalid_meta")
  expect_null(store$last_enqueued())
})

test_that("a heightmap whose dimensions contradict the sidecar is rejected", {
  res <- handle_render(
    list(heightmap = heightmap_bytes(32, 24), meta = meta_json(64, 48), params = NULL),
    test_deps()
  )

  expect_equal(res$status, 400)
  expect_equal(res$body$error, "invalid_heightmap")
  expect_match(res$body$message, "24x32|32x24")
})

test_that("something that is not a png at all is rejected", {
  res <- handle_render(
    list(heightmap = as.raw(rep(0, 64)), meta = meta_json(), params = NULL),
    test_deps()
  )

  expect_equal(res$status, 400)
  expect_equal(res$body$error, "invalid_heightmap")
})

test_that("an unknown render parameter is rejected, never silently dropped", {
  store <- fake_store()
  res <- handle_render(
    list(heightmap = heightmap_bytes(), meta = meta_json(),
         params = '{"max_edge":256,"sneaky":true}'),
    test_deps(store)
  )

  expect_equal(res$status, 400)
  expect_equal(res$body$error, "unknown_parameter")
  expect_match(res$body$message, "sneaky")
  expect_null(store$last_enqueued())
})

test_that("a size beyond what the box can shade is refused with the ceiling in the message", {
  res <- handle_render(
    list(heightmap = heightmap_bytes(), meta = meta_json(), params = '{"max_edge":9000}'),
    test_deps()
  )

  expect_equal(res$status, 400)
  expect_equal(res$body$error, "max_edge_too_large")
  expect_match(res$body$message, "[0-9]+")
})

test_that("cores is clamped rather than trusted — the neighbours share this box", {
  store <- fake_store()
  handle_render(
    list(heightmap = heightmap_bytes(), meta = meta_json(), params = '{"cores":64}'),
    test_deps(store)
  )

  expect_equal(store$last_enqueued()$params$cores, 1)
})

test_that("an oversized upload is refused before it is written", {
  deps <- test_deps()
  deps$max_upload_bytes <- 128
  res <- handle_render(
    list(heightmap = heightmap_bytes(64, 64), meta = meta_json(64, 64), params = NULL),
    deps
  )

  expect_equal(res$status, 400)
  expect_equal(res$body$error, "upload_too_large")
})

test_that("a full queue is a 503, not a dropped request", {
  res <- handle_render(
    list(heightmap = heightmap_bytes(), meta = meta_json(), params = NULL),
    test_deps(fake_store(accept = FALSE))
  )

  expect_equal(res$status, 503)
  expect_equal(res$body$error, "queue_full")
})

# --- render: the cache short-circuit --------------------------------------------------------

test_that("a cache hit answers immediately and creates no job", {
  cache_root <- file.path(tmp, paste0("hit-cache-", sample.int(1e9, 1)))
  store <- fake_store()
  deps <- test_deps(store, cache_root = cache_root)
  upload <- list(heightmap = heightmap_bytes(), meta = meta_json(), params = NULL)

  # First call misses and enqueues; plant its result as if the worker had finished.
  first <- handle_render(upload, deps)
  expect_equal(first$status, 202)
  src <- file.path(tmp, "planted.png")
  png::writePNG(array(0.5, dim = c(4, 4, 3)), src)
  cache_put(cache_root, first$body$cache_key, src)

  store2 <- fake_store()
  second <- handle_render(upload, test_deps(store2, cache_root = cache_root))

  expect_equal(second$status, 200)
  expect_true(second$body$cached)
  expect_equal(second$body$state, "done")
  expect_equal(second$body$cache_key, first$body$cache_key)
  expect_null(store2$last_enqueued())
})

# --- jobs -----------------------------------------------------------------------------------

test_that("a running job reports its stage", {
  job <- list(job_id = strrep("b", 32), state = "running", stage = "ray_shade",
              stages_done = list(resize = 0.3, sphere_shade = 1.2))
  res <- handle_job(strrep("b", 32), test_deps(fake_store(setNames(list(job), strrep("b", 32)))))

  expect_equal(res$status, 200)
  expect_equal(res$body$state, "running")
  expect_equal(res$body$stage, "ray_shade")
  expect_equal(res$body$stages_done$sphere_shade, 1.2)
})

test_that("an unknown job is a 404", {
  res <- handle_job(strrep("c", 32), test_deps())

  expect_equal(res$status, 404)
  expect_equal(res$body$error, "unknown_job")
})

test_that("a malformed job id is rejected before it becomes a path", {
  for (bad in c("../../etc/passwd", "short", strrep("A", 32), "")) {
    res <- handle_job(bad, test_deps())
    expect_equal(res$status, 400, info = bad)
    expect_equal(res$body$error, "invalid_job_id", info = bad)
  }
})

# --- results ----------------------------------------------------------------------------------

test_that("a finished job hands back the png", {
  key <- strrep("d", 64)
  cache_root <- file.path(tmp, paste0("res-cache-", sample.int(1e9, 1)))
  src <- file.path(tmp, "result.png")
  png::writePNG(array(0.25, dim = c(4, 4, 3)), src)
  cache_put(cache_root, key, src)

  job <- list(job_id = strrep("e", 32), state = "done", cache_key = key)
  deps <- test_deps(fake_store(setNames(list(job), strrep("e", 32))), cache_root = cache_root)

  res <- handle_result(strrep("e", 32), deps)

  expect_equal(res$status, 200)
  expect_equal(res$content_type, "image/png")
  expect_true(file.exists(res$file))
})

test_that("polling a running job for its result is a 409, not a 404", {
  job <- list(job_id = strrep("f", 32), state = "running", stage = "ray_shade")
  res <- handle_result(strrep("f", 32),
                       test_deps(fake_store(setNames(list(job), strrep("f", 32)))))

  expect_equal(res$status, 409)
  expect_equal(res$body$error, "not_ready")
})

test_that("a failed job reports why rather than pretending to be pending", {
  job <- list(job_id = strrep("1", 32), state = "failed", error = "ray_shade ran out of memory")
  deps <- test_deps(fake_store(setNames(list(job), strrep("1", 32))))

  expect_equal(handle_job(strrep("1", 32), deps)$body$error, "ray_shade ran out of memory")
  expect_equal(handle_result(strrep("1", 32), deps)$status, 409)
})

test_that("a done job whose png has been evicted is honest about it", {
  job <- list(job_id = strrep("2", 32), state = "done", cache_key = strrep("9", 64))
  res <- handle_result(strrep("2", 32), test_deps(fake_store(setNames(list(job), strrep("2", 32)))))

  expect_equal(res$status, 410)
  expect_equal(res$body$error, "result_evicted")
})

# --- results by cache key (the cache-hit collection path) ---------------------------------

test_that("a cached png can be collected by key, with no job involved", {
  key <- strrep("7", 64)
  cache_root <- file.path(tmp, paste0("key-cache-", sample.int(1e9, 1)))
  src <- file.path(tmp, "by-key.png")
  png::writePNG(array(0.4, dim = c(4, 4, 3)), src)
  cache_put(cache_root, key, src)

  res <- handle_result_by_key(key, test_deps(cache_root = cache_root))

  expect_equal(res$status, 200)
  expect_equal(res$content_type, "image/png")
})

test_that("an unknown cache key is a 404", {
  res <- handle_result_by_key(strrep("8", 64), test_deps())

  expect_equal(res$status, 404)
  expect_equal(res$body$error, "unknown_result")
})

test_that("a malformed cache key is rejected before it becomes a path", {
  for (bad in c("../../etc/passwd", strrep("a", 32), strrep("A", 64), "")) {
    res <- handle_result_by_key(bad, test_deps())
    expect_equal(res$status, 400, info = bad)
    expect_equal(res$body$error, "invalid_cache_key", info = bad)
  }
})

# --- error shape --------------------------------------------------------------------------------

test_that("no error response leaks a filesystem path", {
  responses <- list(
    handle_render(list(heightmap = as.raw(rep(0, 8)), meta = meta_json(), params = NULL), test_deps()),
    handle_render(list(heightmap = heightmap_bytes(), meta = "{bad json", params = NULL), test_deps()),
    handle_job("nope", test_deps()),
    handle_result(strrep("3", 32), test_deps())
  )

  for (res in responses) {
    expect_true(is.character(res$body$error) && nzchar(res$body$error))
    expect_true(is.character(res$body$message))
    expect_false(grepl("/tmp|/app|/cache|/work|/Users", res$body$message))
  }
})

cat("\nservice.R: all tests passed\n")
