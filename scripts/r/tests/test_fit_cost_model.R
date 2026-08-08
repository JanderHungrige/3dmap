# Tests for the cost model fit and the ladder derived from it.
#
#   Rscript scripts/r/tests/test_fit_cost_model.R

suppressPackageStartupMessages(library(testthat))

this_file <- sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value = TRUE)[1])
this_dir <- dirname(normalizePath(this_file))
source(file.path(this_dir, "..", "fit_cost_model.R"))

#' Synthetic runs on a known line, so the fit has a right answer to find.
runs_on_line <- function(sizes, bytes_per_px, base_bytes, secs_per_px, ok = TRUE) {
  lapply(sizes, function(n) {
    px <- n * n
    list(
      ok = ok,
      pixels = px,
      peak_bytes = base_bytes + bytes_per_px * px,
      timings = list(
        sphere_shade = secs_per_px * px,
        ray_shade = 2 * secs_per_px * px,
        total = 3 * secs_per_px * px
      )
    )
  })
}

test_that("recovers a known bytes-per-pixel slope and intercept", {
  runs <- runs_on_line(c(256, 512, 1024, 1536), bytes_per_px = 40, base_bytes = 2e8, secs_per_px = 1e-6)

  model <- fit_cost_model(runs)

  expect_equal(model$bytes_per_pixel$slope, 40, tolerance = 1e-6)
  expect_equal(model$bytes_per_pixel$intercept, 2e8, tolerance = 1)
  expect_lt(model$bytes_per_pixel$residual_pct, 1e-6)
})

test_that("fits each stage separately rather than one aggregate", {
  runs <- runs_on_line(c(256, 512, 1024), bytes_per_px = 40, base_bytes = 1e8, secs_per_px = 2e-6)

  model <- fit_cost_model(runs)

  expect_equal(model$seconds_per_pixel$sphere_shade$slope, 2e-6, tolerance = 1e-12)
  # ray_shade is twice as expensive per pixel in the fixture; a single constant
  # would have averaged that away.
  expect_equal(model$seconds_per_pixel$ray_shade$slope, 4e-6, tolerance = 1e-12)
})

test_that("total is not counted as a stage", {
  model <- fit_cost_model(runs_on_line(c(128, 256), 40, 1e8, 1e-6))

  expect_false("total" %in% names(model$seconds_per_pixel))
  expect_true(is.finite(model$seconds_total$slope))
})

test_that("reports a non-zero residual when the data is not a line", {
  runs <- runs_on_line(c(256, 512, 1024, 2048), 40, 1e8, 1e-6)
  runs[[3]]$peak_bytes <- runs[[3]]$peak_bytes * 2 # an outlier

  model <- fit_cost_model(runs)

  expect_gt(model$bytes_per_pixel$residual_pct, 1)
})

test_that("failed runs are excluded from the fit but counted", {
  good <- runs_on_line(c(256, 512, 1024), 40, 1e8, 1e-6)
  bad <- list(list(ok = FALSE, pixels = 4096^2, peak_bytes = NA, timings = list()))

  model <- fit_cost_model(c(good, bad))

  expect_equal(model$runs_fitted, 3)
  expect_equal(model$runs_failed, 1)
  expect_equal(model$bytes_per_pixel$slope, 40, tolerance = 1e-6)
})

test_that("refuses to fit when nothing succeeded", {
  expect_error(
    fit_cost_model(list(list(ok = FALSE, pixels = 1, peak_bytes = NA, timings = list()))),
    "no successful runs"
  )
})

test_that("a single run still yields a usable slope", {
  model <- fit_cost_model(runs_on_line(512, 40, 0, 1e-6))

  expect_equal(model$bytes_per_pixel$slope, 40, tolerance = 1e-6)
  expect_equal(model$bytes_per_pixel$n, 1)
})

test_that("ladder is bounded by memory when memory is the scarce thing", {
  # 400 MB usable at 40 bytes/px -> 10M pixels, well under a 4096^2 texture.
  ladder <- derive_ladder(
    usable_bytes = 400e6, bytes_per_pixel = 40,
    source_pixels = 50e6, max_texture_px = 4096
  )

  expect_equal(ladder$bound_by, "memory")
  expect_equal(ladder$ceiling_pixels, 10e6)
})

test_that("ladder is bounded by the client texture limit on a large box", {
  # Plenty of RAM and a huge source: the GPU becomes the binding constraint.
  ladder <- derive_ladder(
    usable_bytes = 64e9, bytes_per_pixel = 40,
    source_pixels = 500e6, max_texture_px = 4096
  )

  expect_equal(ladder$bound_by, "texture")
  expect_equal(ladder$ceiling_pixels, 4096^2)
})

test_that("ladder never exceeds the source resolution", {
  ladder <- derive_ladder(
    usable_bytes = 64e9, bytes_per_pixel = 40,
    source_pixels = 1e6, max_texture_px = 8192
  )

  expect_equal(ladder$bound_by, "source")
  expect_equal(ladder$levels$crazy$pixels, 1e6)
})

test_that("high leaves headroom rather than being the maximum", {
  ladder <- derive_ladder(400e6, 40, 50e6)

  expect_lt(ladder$levels$high$pixels, ladder$levels$crazy$pixels)
  expect_lt(ladder$levels$high$pixels, ladder$levels$very_high$pixels)
})

test_that("levels increase monotonically", {
  ladder <- derive_ladder(400e6, 40, 50e6)
  edges <- vapply(
    c("low", "mid", "high", "very_high", "crazy"),
    function(n) ladder$levels[[n]]$max_edge, numeric(1)
  )

  expect_equal(edges, sort(edges))
})

test_that("refuses to derive a ladder from an unmeasured constant", {
  expect_error(derive_ladder(400e6, NA, 50e6), "positive measurement")
  expect_error(derive_ladder(400e6, 0, 50e6), "positive measurement")
})

cat("\nfit_cost_model.R: all tests passed\n")
