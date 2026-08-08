# Decoder tests for the heightmap wire format.
#
#   Rscript scripts/r/tests/test_heightmap.R
#
# The cross-language round trip (TypeScript packs, R reads) is asserted separately by
# lib/__tests__/heightmapCrossLang.test.ts, which shells out to this same decoder. These
# tests cover the R side's own logic: byte recovery, orientation, and the guards.

suppressPackageStartupMessages({
  library(testthat)
  library(png)
  library(jsonlite)
})

# Resolve the module relative to this file, so the suite runs from any cwd.
this_file <- sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value = TRUE)[1])
this_dir <- dirname(normalizePath(this_file))
source(file.path(this_dir, "..", "heightmap.R"))

tmp <- tempdir()

#' Write a packed heightmap the way the TypeScript encoder does.
write_fixture <- function(elev_rows, meta, name) {
  h <- nrow(elev_rows)
  w <- ncol(elev_rows)
  u16 <- round((elev_rows - meta$minElevation) / meta$scale)
  u16[u16 < 0] <- 0
  u16[u16 > 65535] <- 65535

  img <- array(0, dim = c(h, w, 4))
  img[, , 1] <- bitwShiftR(u16, 8) / 255
  img[, , 2] <- bitwAnd(u16, 255L) / 255
  img[, , 3] <- 0
  img[, , 4] <- 1

  png_path <- file.path(tmp, paste0(name, ".png"))
  meta_path <- file.path(tmp, paste0(name, ".json"))
  png::writePNG(img, png_path)
  write(jsonlite::toJSON(meta, auto_unbox = TRUE, digits = NA), meta_path)
  list(png = png_path, meta = meta_path)
}

meta_for <- function(elev, w, h, mpp = 9.55) {
  lo <- min(elev)
  hi <- max(elev)
  list(
    width = w, height = h, metersPerPixel = mpp,
    minElevation = lo, scale = max((hi - lo) / 65535, 1e-6),
    renderVersion = "test-1"
  )
}

test_that("recovers elevations in metres", {
  elev <- matrix(c(0, 100, 200, 300, 400, 500), nrow = 2, byrow = TRUE)
  m <- meta_for(elev, w = 3, h = 2)
  f <- write_fixture(elev, m, "basic")

  out <- read_heightmap_png(f$png, f$meta)

  expect_equal(dim(out$mat), c(3, 2)) # transposed: [x, y]
  expect_lt(max(abs(sort(as.vector(out$mat)) - sort(as.vector(elev)))), 0.1)
})

test_that("puts north at the far end of the y axis, not the near one", {
  # Row 0 is north and low; row 1 is south and high. After the orientation change
  # rayshader indexes [x, y] with y increasing northwards, so the LAST column is north.
  elev <- matrix(c(0, 0, 500, 500), nrow = 2, byrow = TRUE)
  m <- meta_for(elev, w = 2, h = 2)
  f <- write_fixture(elev, m, "orient")

  out <- read_heightmap_png(f$png, f$meta)

  expect_lt(abs(out$mat[1, 2] - 0), 0.1) # north row landed in column 2
  expect_lt(abs(out$mat[1, 1] - 500), 0.1) # south row in column 1
})

test_that("carries metersPerPixel through, since zscale depends on it", {
  elev <- matrix(c(10, 20, 30, 40), nrow = 2, byrow = TRUE)
  m <- meta_for(elev, w = 2, h = 2, mpp = 4.25)
  f <- write_fixture(elev, m, "mpp")

  out <- read_heightmap_png(f$png, f$meta)

  expect_equal(out$meta$metersPerPixel, 4.25)
})

test_that("keeps decimetre fidelity across a wide range", {
  set.seed(1)
  elev <- matrix(runif(400, min = -50, max = 3800), nrow = 20)
  m <- meta_for(elev, w = 20, h = 20)
  f <- write_fixture(elev, m, "range")

  out <- read_heightmap_png(f$png, f$meta)

  expect_lt(max(abs(sort(as.vector(out$mat)) - sort(as.vector(elev)))), 0.1)
})

test_that("rejects a png whose size disagrees with the metadata", {
  elev <- matrix(c(1, 2, 3, 4), nrow = 2)
  m <- meta_for(elev, w = 2, h = 2)
  f <- write_fixture(elev, m, "mismatch")

  bad <- jsonlite::fromJSON(f$meta)
  bad$width <- 99
  bad_path <- file.path(tmp, "mismatch-bad.json")
  write(jsonlite::toJSON(bad, auto_unbox = TRUE, digits = NA), bad_path)

  expect_error(read_heightmap_png(f$png, bad_path), "meta says")
})

test_that("rejects metadata missing the fields the renderer needs", {
  elev <- matrix(c(1, 2, 3, 4), nrow = 2)
  m <- meta_for(elev, w = 2, h = 2)
  f <- write_fixture(elev, m, "incomplete")

  bad <- jsonlite::fromJSON(f$meta)
  bad$metersPerPixel <- NULL
  bad_path <- file.path(tmp, "incomplete-bad.json")
  write(jsonlite::toJSON(bad, auto_unbox = TRUE, digits = NA), bad_path)

  expect_error(read_heightmap_png(f$png, bad_path), "metersPerPixel")
})

test_that("reports a missing file plainly", {
  expect_error(read_heightmap_png("/nope/x.png", "/nope/x.json"), "png not found")
})

cat("\nheightmap.R: all tests passed\n")
