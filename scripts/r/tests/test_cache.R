# Tests for the relief cache (doc 26).
#
#   Rscript scripts/r/tests/test_cache.R
#
# The key tests are the point of this suite: a missing input is not a cache bug, it is a
# wrong image served fast. Every one of them mutates exactly one input and demands a miss.

suppressPackageStartupMessages(library(testthat))

this_file <- sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value = TRUE)[1])
this_dir <- dirname(normalizePath(this_file))
source(file.path(this_dir, "..", "cache.R"))

# --- fixtures -------------------------------------------------------------------------

fake_meta <- function(...) {
  base <- list(
    width = 256, height = 192, minElevation = 12.5,
    scale = 0.0125, metersPerPixel = 9.55, renderVersion = "test-1"
  )
  utils::modifyList(base, list(...))
}

fake_params <- function(...) {
  base <- list(
    max_edge = 1024, texture = "imhof1", height_alpha = 0.5,
    ray_maxsearch = 300, ray_sunaltitude = 45, ray_sunangle = 315,
    ambient = TRUE, ambient_sunbreaks = 24, cores = 1
  )
  utils::modifyList(base, list(...))
}

#' A file with deterministic bytes, so the content hash has a known input.
write_bytes <- function(dir, name, bytes) {
  path <- file.path(dir, name)
  writeBin(as.raw(bytes), path)
  path
}

with_tmpdir <- function(code) {
  dir <- file.path(tempdir(), paste0("cache-test-", as.integer(runif(1, 1, 1e9))))
  dir.create(dir, recursive = TRUE, showWarnings = FALSE)
  on.exit(unlink(dir, recursive = TRUE), add = TRUE)
  code(dir)
}

# --- the closed enumeration -----------------------------------------------------------

#' relief_params()' formals, without loading rayshader.
#'
#' Parsing rather than sourcing keeps this test a statement about the parameter list
#' itself — it must hold on any machine, including one with no graphics stack, because
#' what it guards is a static classification and not a render.
relief_param_names <- function() {
  exprs <- parse(file.path(this_dir, "..", "relief.R"))
  for (e in exprs) {
    if (is.call(e) && as.character(e[[1]]) %in% c("<-", "=") &&
        identical(as.character(e[[2]]), "relief_params")) {
      return(names(formals(eval(e[[3]]))))
    }
  }
  stop("relief_params not found in relief.R")
}

test_that("every relief_params field is classified exactly once", {
  # This is the guard, checked against the real parameter list rather than a copy.
  actual <- relief_param_names()
  classified <- c(CACHE_KEY_PARAMS, CACHE_EXCLUDED_PARAMS)

  expect_setequal(actual, classified)
  expect_equal(length(intersect(CACHE_KEY_PARAMS, CACHE_EXCLUDED_PARAMS)), 0)
})

test_that("an unclassified parameter is a hard error, not a silent omission", {
  with_tmpdir(function(dir) {
    hm <- write_bytes(dir, "h.png", 1:32)
    expect_error(
      cache_key(hm, fake_meta(), fake_params(new_knob = 7)),
      "unclassified render parameter"
    )
  })
})

test_that("renderVersion is required — it is how the script invalidates the cache", {
  with_tmpdir(function(dir) {
    hm <- write_bytes(dir, "h.png", 1:32)
    meta <- fake_meta()
    meta$renderVersion <- NULL
    expect_error(cache_key(hm, meta, fake_params()), "renderVersion")
  })
})

# --- one mutation per test, each demanding a miss ---------------------------------------

test_that("changing any keyed input changes the key", {
  with_tmpdir(function(dir) {
    hm <- write_bytes(dir, "h.png", 1:32)
    other <- write_bytes(dir, "other.png", c(1:31, 99))
    base <- cache_key(hm, fake_meta(), fake_params())

    mutations <- list(
      "heightmap bytes"  = cache_key(other, fake_meta(), fake_params()),
      "width"            = cache_key(hm, fake_meta(width = 257), fake_params()),
      "height"           = cache_key(hm, fake_meta(height = 193), fake_params()),
      "minElevation"     = cache_key(hm, fake_meta(minElevation = 12.6), fake_params()),
      "scale"            = cache_key(hm, fake_meta(scale = 0.0126), fake_params()),
      "metersPerPixel"   = cache_key(hm, fake_meta(metersPerPixel = 9.56), fake_params()),
      "renderVersion"    = cache_key(hm, fake_meta(renderVersion = "test-2"), fake_params()),
      "max_edge"         = cache_key(hm, fake_meta(), fake_params(max_edge = 2048)),
      "texture"          = cache_key(hm, fake_meta(), fake_params(texture = "desert")),
      "height_alpha"     = cache_key(hm, fake_meta(), fake_params(height_alpha = 0.6)),
      "ray_maxsearch"    = cache_key(hm, fake_meta(), fake_params(ray_maxsearch = 1500)),
      "ray_sunaltitude"  = cache_key(hm, fake_meta(), fake_params(ray_sunaltitude = 30)),
      "ray_sunangle"     = cache_key(hm, fake_meta(), fake_params(ray_sunangle = 135)),
      "ambient"          = cache_key(hm, fake_meta(), fake_params(ambient = FALSE)),
      "ambient_sunbreaks" = cache_key(hm, fake_meta(), fake_params(ambient_sunbreaks = 12))
    )

    for (name in names(mutations)) {
      expect_false(identical(mutations[[name]], base),
                   info = paste("mutating", name, "did not change the key"))
    }
    # And every mutation is distinct from every other, not just from the base.
    expect_equal(length(unique(unlist(mutations))), length(mutations))
  })
})

test_that("cores is excluded — it changes speed, not pixels", {
  with_tmpdir(function(dir) {
    hm <- write_bytes(dir, "h.png", 1:32)
    expect_equal(
      cache_key(hm, fake_meta(), fake_params(cores = 1)),
      cache_key(hm, fake_meta(), fake_params(cores = 4))
    )
  })
})

test_that("the key is a stable hex sha256, not a caller string", {
  with_tmpdir(function(dir) {
    hm <- write_bytes(dir, "h.png", 1:32)
    key <- cache_key(hm, fake_meta(), fake_params())

    expect_match(key, "^[0-9a-f]{64}$")
    expect_equal(key, cache_key(hm, fake_meta(), fake_params()))
  })
})

test_that("near-identical doubles do not collide", {
  with_tmpdir(function(dir) {
    hm <- write_bytes(dir, "h.png", 1:32)
    expect_false(identical(
      cache_key(hm, fake_meta(metersPerPixel = 0.1), fake_params()),
      cache_key(hm, fake_meta(metersPerPixel = 0.1 + 1e-16), fake_params())
    ))
  })
})

test_that("a logical cannot alias a number", {
  with_tmpdir(function(dir) {
    hm <- write_bytes(dir, "h.png", 1:32)
    expect_false(identical(
      cache_key(hm, fake_meta(), fake_params(ambient = TRUE)),
      cache_key(hm, fake_meta(), fake_params(ambient = 1))
    ))
  })
})

# --- storage --------------------------------------------------------------------------

test_that("a put then a get round-trips the bytes", {
  with_tmpdir(function(dir) {
    root <- file.path(dir, "cache")
    src <- write_bytes(dir, "render.png", 1:64)
    key <- strrep("a", 64)

    cache_put(root, key, src)
    hit <- cache_get(root, key)

    expect_false(is.null(hit))
    expect_equal(readBin(hit, "raw", 64), as.raw(1:64))
  })
})

test_that("a miss returns NULL rather than erroring", {
  with_tmpdir(function(dir) {
    expect_null(cache_get(file.path(dir, "cache"), strrep("b", 64)))
  })
})

test_that("an unmounted cache degrades to no caching, never to a crash", {
  expect_null(cache_get("/definitely/not/mounted", strrep("c", 64)))
})

test_that("a temp file never satisfies a lookup", {
  with_tmpdir(function(dir) {
    root <- file.path(dir, "cache")
    dir.create(root)
    key <- strrep("d", 64)
    # Exactly what an OOM-killed render leaves behind.
    writeBin(as.raw(1:16), file.path(root, paste0(".tmp-", key, "-42-1")))

    expect_null(cache_get(root, key))
    expect_equal(cache_stats(root)$entries, 0)
    expect_equal(cache_stats(root)$temp_files, 1)
  })
})

test_that("the write is atomic — no temp residue after a successful put", {
  with_tmpdir(function(dir) {
    root <- file.path(dir, "cache")
    src <- write_bytes(dir, "render.png", 1:64)

    cache_put(root, strrep("e", 64), src)

    expect_equal(cache_stats(root)$temp_files, 0)
    expect_equal(cache_stats(root)$entries, 1)
  })
})

test_that("keys that are not hex sha256 are rejected at the storage boundary", {
  with_tmpdir(function(dir) {
    root <- file.path(dir, "cache")
    src <- write_bytes(dir, "render.png", 1:8)

    expect_error(cache_get(root, "../../etc/passwd"), "not a valid cache key")
    expect_error(cache_put(root, "../escape", src), "not a valid cache key")
    expect_error(cache_get(root, strrep("A", 64)), "not a valid cache key")
  })
})

# --- eviction ---------------------------------------------------------------------------

test_that("the sweep evicts least-recently-used until under the cap", {
  with_tmpdir(function(dir) {
    root <- file.path(dir, "cache")
    src <- write_bytes(dir, "render.png", rep(7, 1000))

    keys <- vapply(1:4, function(i) strrep(as.character(i), 64), character(1))
    for (i in seq_along(keys)) {
      cache_put(root, keys[i], src, cap_bytes = Inf)
      # Distinct mtimes, oldest first.
      Sys.setFileTime(file.path(root, paste0(keys[i], ".png")), Sys.time() - (10 - i) * 60)
    }
    expect_equal(cache_stats(root)$entries, 4)

    # Room for two entries only.
    result <- cache_sweep(root, cap_bytes = 2500)

    expect_equal(cache_stats(root)$entries, 2)
    expect_equal(result$evicted, 2)
    # The two oldest went; the two newest stayed.
    expect_null(cache_get(root, keys[1]))
    expect_null(cache_get(root, keys[2]))
    expect_false(is.null(cache_get(root, keys[3])))
    expect_false(is.null(cache_get(root, keys[4])))
  })
})

test_that("a hit refreshes recency, so a popular entry survives the sweep", {
  with_tmpdir(function(dir) {
    root <- file.path(dir, "cache")
    src <- write_bytes(dir, "render.png", rep(7, 1000))
    keys <- vapply(1:3, function(i) strrep(as.character(i), 64), character(1))

    for (i in seq_along(keys)) {
      cache_put(root, keys[i], src, cap_bytes = Inf)
      Sys.setFileTime(file.path(root, paste0(keys[i], ".png")), Sys.time() - (10 - i) * 60)
    }

    # The oldest entry gets used — it must now outrank the others.
    cache_get(root, keys[1])
    cache_sweep(root, cap_bytes = 1500)

    expect_false(is.null(cache_get(root, keys[1])))
    expect_equal(cache_stats(root)$entries, 1)
  })
})

test_that("an entry larger than the whole cap is kept rather than deleted for nothing", {
  with_tmpdir(function(dir) {
    root <- file.path(dir, "cache")
    src <- write_bytes(dir, "big.png", rep(7, 5000))

    cache_put(root, strrep("f", 64), src, cap_bytes = 1000)

    # Evicting it would leave an empty cache AND no result — strictly worse.
    expect_equal(cache_stats(root)$entries, 1)
  })
})

test_that("put sweeps automatically, so the cap holds without a timer", {
  with_tmpdir(function(dir) {
    root <- file.path(dir, "cache")
    src <- write_bytes(dir, "render.png", rep(7, 1000))

    for (i in 1:5) {
      cache_put(root, strrep(as.character(i), 64), src, cap_bytes = 2500)
      Sys.setFileTime(file.path(root, paste0(strrep(as.character(i), 64), ".png")),
                      Sys.time() + i)
    }

    expect_lte(cache_stats(root)$bytes, 2500)
  })
})

test_that("stale temp files are reaped by the sweep", {
  with_tmpdir(function(dir) {
    root <- file.path(dir, "cache")
    dir.create(root)
    old <- file.path(root, paste0(".tmp-", strrep("a", 64), "-1-1"))
    fresh <- file.path(root, paste0(".tmp-", strrep("b", 64), "-2-1"))
    writeBin(as.raw(1:16), old)
    writeBin(as.raw(1:16), fresh)
    Sys.setFileTime(old, Sys.time() - 7200)

    cache_sweep(root, cap_bytes = Inf, temp_ttl_seconds = 3600)

    expect_false(file.exists(old))
    expect_true(file.exists(fresh))
  })
})

test_that("the cap comes from the environment when the caller does not say", {
  withr::with_envvar(c(RELIEF_CACHE_MAX_BYTES = "12345"), {
    expect_equal(cache_cap_bytes(), 12345)
  })
  withr::with_envvar(c(RELIEF_CACHE_MAX_BYTES = NA), {
    expect_equal(cache_cap_bytes(), 2 * 1024^3)
  })
  withr::with_envvar(c(RELIEF_CACHE_MAX_BYTES = "not-a-number"), {
    expect_equal(cache_cap_bytes(), 2 * 1024^3)
  })
})

cat("\ncache.R: all tests passed\n")
