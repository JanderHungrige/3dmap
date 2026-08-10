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
  # 400 MB usable, no intercept, at 40 bytes/px -> 10M pixels, under a 4096^2 texture.
  ladder <- derive_ladder(
    usable_bytes = 400e6, bytes_per_pixel = 40, source_pixels = 50e6,
    memory_intercept_bytes = 0, max_texture_px = 4096
  )

  expect_equal(ladder$bound_by, "memory")
  expect_equal(ladder$ceiling_pixels, 10e6)
})

test_that("ladder is bounded by the client texture limit on a large box", {
  # Plenty of RAM and a huge source: the GPU becomes the binding constraint.
  ladder <- derive_ladder(
    usable_bytes = 64e9, bytes_per_pixel = 40, source_pixels = 500e6,
    memory_intercept_bytes = 0, max_texture_px = 4096
  )

  expect_equal(ladder$bound_by, "texture")
  expect_equal(ladder$ceiling_pixels, 4096^2)
})

test_that("ladder never exceeds the source resolution", {
  ladder <- derive_ladder(
    usable_bytes = 64e9, bytes_per_pixel = 40, source_pixels = 1e6,
    memory_intercept_bytes = 0, max_texture_px = 8192
  )

  expect_equal(ladder$bound_by, "source")
  expect_equal(ladder$levels$crazy$pixels, 1e6)
})

test_that("high leaves headroom rather than being the maximum", {
  ladder <- derive_ladder(400e6, 40, 50e6, memory_intercept_bytes = 0)

  expect_lt(ladder$levels$high$pixels, ladder$levels$crazy$pixels)
  expect_lt(ladder$levels$high$pixels, ladder$levels$very_high$pixels)
})

test_that("levels increase monotonically", {
  ladder <- derive_ladder(400e6, 40, 50e6, memory_intercept_bytes = 0)
  edges <- vapply(
    c("low", "mid", "high", "very_high", "crazy"),
    function(n) ladder$levels[[n]]$max_edge, numeric(1)
  )

  expect_equal(edges, sort(edges))
})

test_that("refuses to derive a ladder from an unmeasured constant", {
  expect_error(derive_ladder(400e6, NA, 50e6, memory_intercept_bytes = 0), "positive measurement")
  expect_error(derive_ladder(400e6, 0, 50e6, memory_intercept_bytes = 0), "positive measurement")
})

# --- The intercept correction (doc 24 known_issue, doc 25 business rule 1) -------------

test_that("the fitted intercept is subtracted before dividing by bytes-per-pixel", {
  # 400 MB usable, but 200 MB of it is R itself before a pixel is shaded.
  # Only the remaining 200 MB buys pixels: 200e6 / 40 = 5M, not 10M.
  ladder <- derive_ladder(
    usable_bytes = 400e6, bytes_per_pixel = 40, source_pixels = 50e6,
    memory_intercept_bytes = 200e6, max_texture_px = 4096
  )

  expect_equal(ladder$bound_by, "memory")
  expect_equal(ladder$ceiling_pixels, 5e6)
  expect_equal(ladder$budget$shading_bytes, 200e6)
})

test_that("the host's real numbers produce a smaller ladder than the old formula did", {
  # The case doc 24 flagged: a 1.5 GB container cap, usable_bytes() safety 0.7,
  # against the measured host constants. The uncorrected formula overstated this.
  usable <- 1.5e9 * 0.7
  ladder <- derive_ladder(
    usable_bytes = usable, bytes_per_pixel = 596.2, source_pixels = 50e6,
    memory_intercept_bytes = 189.5e6, max_texture_px = 8192
  )

  uncorrected <- usable / 596.2

  expect_equal(ladder$bound_by, "memory")
  expect_equal(ladder$ceiling_pixels, (usable - 189.5e6) / 596.2)
  expect_lt(ladder$ceiling_pixels, uncorrected)
  # The overstatement is material, not a rounding detail.
  expect_gt(uncorrected / ladder$ceiling_pixels, 1.2)
})

test_that("shading budget floors at zero rather than going negative", {
  # An intercept larger than the whole allowance must not produce negative pixels.
  expect_error(
    derive_ladder(
      usable_bytes = 100e6, bytes_per_pixel = 40, source_pixels = 50e6,
      memory_intercept_bytes = 200e6
    ),
    "no memory left to shade"
  )
})

test_that("refuses a ladder whose smallest level is not a map", {
  # Budget buys a few pixels; low (0.15 of it) lands under min_edge.
  expect_error(
    derive_ladder(
      usable_bytes = 190e6, bytes_per_pixel = 596.2, source_pixels = 50e6,
      memory_intercept_bytes = 189.5e6, min_edge = 64
    ),
    "below the minimum usable edge"
  )
})

test_that("min_edge is a parameter, not a hardcoded judgement", {
  args <- list(
    usable_bytes = 190e6, bytes_per_pixel = 596.2, source_pixels = 50e6,
    memory_intercept_bytes = 189.5e6
  )

  expect_error(do.call(derive_ladder, c(args, list(min_edge = 64))))
  # Same budget, a caller that considers a thumbnail acceptable, gets a ladder.
  ladder <- do.call(derive_ladder, c(args, list(min_edge = 4)))
  expect_gte(ladder$levels$low$max_edge, 4)
})

# --- The payload the service serialises (doc 25 data model) ---------------------------

test_that("each level carries an estimated duration from the fitted constants", {
  ladder <- derive_ladder(
    usable_bytes = 400e6, bytes_per_pixel = 40, source_pixels = 50e6,
    memory_intercept_bytes = 0, seconds_per_pixel = 1.784e-05, seconds_intercept = 2
  )

  expect_equal(ladder$levels$crazy$estimated_seconds, 2 + 1.784e-05 * 10e6)
  expect_equal(ladder$levels$high$estimated_seconds, 2 + 1.784e-05 * 5e6)
  # Longer render for more pixels — the ordering a user reads off the menu.
  expect_lt(ladder$levels$low$estimated_seconds, ladder$levels$crazy$estimated_seconds)
})

test_that("an unmeasured timing constant yields NA, never a confident zero", {
  ladder <- derive_ladder(400e6, 40, 50e6, memory_intercept_bytes = 0)

  expect_true(is.na(ladder$levels$high$estimated_seconds))
  expect_true(is.na(ladder$constants$seconds_per_pixel))
})

test_that("the ladder carries the constants it was computed from", {
  ladder <- derive_ladder(
    usable_bytes = 400e6, bytes_per_pixel = 596.2, source_pixels = 50e6,
    memory_intercept_bytes = 189.5e6, seconds_per_pixel = 1.784e-05
  )

  expect_equal(ladder$constants$bytes_per_pixel, 596.2)
  expect_equal(ladder$constants$seconds_per_pixel, 1.784e-05)
  expect_equal(ladder$budget$memory_intercept_bytes, 189.5e6)
  expect_equal(ladder$budget$usable_bytes, 400e6)
})

test_that("the default level is high, and it is one of the offered levels", {
  ladder <- derive_ladder(400e6, 40, 50e6, memory_intercept_bytes = 0)

  expect_equal(ladder$default_level, "high")
  expect_true(ladder$default_level %in% names(ladder$levels))
})

cat("\nfit_cost_model.R: all tests passed\n")
