# Proof for the one exclusion in the cache key (doc 26).
#
#   RGL_USE_NULL=TRUE Rscript scripts/r/tests/test_cache_cores.R
#
# `cores` is deliberately NOT part of the cache key, on the argument that it changes how
# many workers compute the shading and not what the shading is. That argument is exactly
# the kind of plausible claim a cache key should never rest on, so it is rendered rather
# than asserted: the same heightmap, shaded serially and in parallel, must produce
# byte-identical PNGs.
#
# Separated from test_cache.R because it needs rayshader and takes real seconds, while
# the rest of the cache suite is pure arithmetic and file handling.

suppressPackageStartupMessages({
  library(testthat)
  library(digest)
})

this_file <- sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value = TRUE)[1])
this_dir <- dirname(normalizePath(this_file))
source(file.path(this_dir, "..", "relief.R"))
source(file.path(this_dir, "..", "cache.R"))

tmp <- tempdir()

#' Terrain with enough relief that ray_shade cannot exit early everywhere — a flat
#' fixture would agree across core counts for the uninteresting reason.
fixture_matrix <- function(nx = 96, ny = 80, relief = 900) {
  outer(
    seq_len(nx), seq_len(ny),
    function(x, y) 300 + relief * (0.5 * sin(x / 7) * cos(y / 5) + 0.3 * sin(x / 2.3))
  )
}

fixture_meta <- list(
  width = 80, height = 96, metersPerPixel = 9.55, minElevation = 0, scale = 0.01
)

render_at <- function(cores, name) {
  out <- file.path(tmp, name)
  render_relief(
    fixture_matrix(), fixture_meta,
    relief_params(cores = cores, ambient = TRUE, ambient_sunbreaks = 8,
                  ray_maxsearch = 200),
    out
  )
  out
}

test_that("multicore is actually engaged at cores > 1", {
  # Guards the proof itself: if relief.R stopped passing multicore, this suite would
  # compare two serial renders and conclude nothing.
  expect_true(any(grepl(
    "multicore\\s*=\\s*params\\$cores\\s*>\\s*1",
    readLines(file.path(this_dir, "..", "relief.R"))
  )))
})

test_that("cores changes speed, not pixels", {
  serial <- render_at(1, "cores-1.png")
  parallel <- render_at(2, "cores-2.png")

  expect_equal(
    digest(file = serial, algo = "sha256"),
    digest(file = parallel, algo = "sha256")
  )
})

test_that("and therefore the same key serves both", {
  # The end the exclusion exists for: a service that changes its own concurrency must
  # still hit the cache written by the previous setting.
  heightmap <- file.path(tmp, "key-input.png")
  writeBin(as.raw(seq_len(64)), heightmap)
  meta <- c(fixture_meta, list(renderVersion = "cores-proof-1"))

  expect_equal(
    cache_key(heightmap, meta, relief_params(cores = 1)),
    cache_key(heightmap, meta, relief_params(cores = 8))
  )
})

cat("\ncache cores exclusion: all tests passed\n")
