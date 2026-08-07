# Tests for the relief renderer.
#
#   Rscript scripts/r/tests/test_relief.R
#
# Deliberately small matrices: these assert behaviour and contracts, not performance.
# The cost model is measured by the calibration sweep (doc 24), not here.

suppressPackageStartupMessages({
  library(testthat)
  library(png)
  library(jsonlite)
})

this_file <- sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value = TRUE)[1])
this_dir <- dirname(normalizePath(this_file))
source(file.path(this_dir, "..", "relief.R"))

tmp <- tempdir()

#' Terrain with real relief, in rayshader's [x, y] orientation.
fixture_matrix <- function(nx = 48, ny = 40, relief = 700) {
  outer(
    seq_len(nx), seq_len(ny),
    function(x, y) 300 + relief * (0.5 * sin(x / 7) * cos(y / 5) + 0.2 * sin(x / 2))
  )
}

fixture_meta <- function(mpp = 9.55) {
  list(width = 40, height = 48, metersPerPixel = mpp, minElevation = 0, scale = 0.01)
}

png_dims <- function(path) {
  img <- png::readPNG(path)
  c(cols = dim(img)[2], rows = dim(img)[1])
}

test_that("writes a png and reports its dimensions", {
  mat <- fixture_matrix()
  out <- file.path(tmp, "basic.png")

  res <- render_relief(mat, fixture_meta(), relief_params(ambient = FALSE), out)

  expect_true(file.exists(out))
  expect_gt(file.info(out)$size, 1000)
  expect_equal(unname(png_dims(out)["cols"]), nrow(mat))
  expect_equal(res$dims[1], nrow(mat))
})

test_that("times every stage it ran", {
  mat <- fixture_matrix()
  out <- file.path(tmp, "timed.png")

  res <- render_relief(mat, fixture_meta(), relief_params(ambient = FALSE), out)

  for (stage in c("sphere_shade", "height_overlay", "ray_shade", "save")) {
    expect_true(stage %in% names(res$timings), info = stage)
    expect_gte(res$timings[[stage]], 0)
  }
  expect_gt(res$timings$total, 0)
})

test_that("skipping ambient occlusion is visible in the timings, not just faster", {
  mat <- fixture_matrix()

  without <- render_relief(
    mat, fixture_meta(), relief_params(ambient = FALSE), file.path(tmp, "no-ao.png")
  )
  with <- render_relief(
    mat, fixture_meta(), relief_params(ambient = TRUE, ambient_sunbreaks = 4),
    file.path(tmp, "ao.png")
  )

  expect_null(without$timings$ambient_shade)
  expect_true("ambient_shade" %in% names(with$timings))
  expect_gt(with$timings$ambient_shade, 0)
})

test_that("max_edge downsamples the long axis", {
  mat <- fixture_matrix(nx = 64, ny = 48)
  out <- file.path(tmp, "resized.png")

  res <- render_relief(mat, fixture_meta(), relief_params(max_edge = 32, ambient = FALSE), out)

  expect_lte(max(res$dims), 32)
  expect_equal(unname(png_dims(out)["cols"]), res$dims[1])
})

test_that("never upsamples — asking for more than the source is a no-op", {
  mat <- fixture_matrix(nx = 24, ny = 20)
  out <- file.path(tmp, "noupsample.png")

  res <- render_relief(mat, fixture_meta(), relief_params(max_edge = 4096, ambient = FALSE), out)

  expect_equal(res$dims[1], 24)
  expect_equal(res$dims[2], 20)
})

test_that("preserves aspect ratio when downsampling", {
  mat <- fixture_matrix(nx = 80, ny = 40)
  out <- file.path(tmp, "aspect.png")

  res <- render_relief(mat, fixture_meta(), relief_params(max_edge = 40, ambient = FALSE), out)

  expect_equal(res$dims[1] / res$dims[2], 2, tolerance = 0.1)
})

test_that("takes zscale from the metadata rather than guessing", {
  mat <- fixture_matrix()

  flat <- render_relief(
    mat, fixture_meta(mpp = 200), relief_params(ambient = FALSE), file.path(tmp, "z-flat.png")
  )
  steep <- render_relief(
    mat, fixture_meta(mpp = 2), relief_params(ambient = FALSE), file.path(tmp, "z-steep.png")
  )

  # Same heights, different ground scale -> genuinely different shading.
  expect_false(identical(
    readBin(flat$path, "raw", file.info(flat$path)$size),
    readBin(steep$path, "raw", file.info(steep$path)$size)
  ))
})

test_that("restores the caller's core setting", {
  options(cores = 3)
  on.exit(options(cores = NULL), add = TRUE)

  render_relief(
    fixture_matrix(24, 20), fixture_meta(),
    relief_params(cores = 1, ambient = FALSE), file.path(tmp, "cores.png")
  )

  expect_equal(options("cores")[[1]], 3)
})

test_that("defaults to a single core, so a shared box is not taken over", {
  expect_equal(relief_params()$cores, 1)
})

test_that("rejects metadata without metersPerPixel instead of guessing zscale", {
  bad <- fixture_meta()
  bad$metersPerPixel <- NULL

  expect_error(
    render_relief(fixture_matrix(16, 16), bad, relief_params(), file.path(tmp, "bad.png")),
    "metersPerPixel"
  )
})

test_that("is deterministic for identical inputs", {
  mat <- fixture_matrix(32, 32)
  a <- file.path(tmp, "det-a.png")
  b <- file.path(tmp, "det-b.png")

  render_relief(mat, fixture_meta(), relief_params(ambient = FALSE), a)
  render_relief(mat, fixture_meta(), relief_params(ambient = FALSE), b)

  expect_identical(
    readBin(a, "raw", file.info(a)$size),
    readBin(b, "raw", file.info(b)$size)
  )
})

cat("\nrelief.R: all tests passed\n")
