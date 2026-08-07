# Tests for the memory probe.
#
#   Rscript scripts/r/tests/test_memory.R
#
# Every cgroup layout is built from fixture directories, so v1, v2, unlimited, malformed
# and absent are all covered without needing a container per case. The real v2 numbers
# used below were measured from `docker run --memory=512m alpine`.

suppressPackageStartupMessages(library(testthat))

this_file <- sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value = TRUE)[1])
this_dir <- dirname(normalizePath(this_file))
source(file.path(this_dir, "..", "memory.R"))

#' Build a fake cgroup tree. NULL means "this file does not exist".
fake_cgroup <- function(v2_max = NULL, v2_current = NULL, v1_limit = NULL, v1_usage = NULL) {
  root <- file.path(tempfile("cgroup"))
  dir.create(file.path(root, "memory"), recursive = TRUE)
  if (!is.null(v2_max)) writeLines(as.character(v2_max), file.path(root, "memory.max"))
  if (!is.null(v2_current)) writeLines(as.character(v2_current), file.path(root, "memory.current"))
  if (!is.null(v1_limit)) writeLines(as.character(v1_limit), file.path(root, "memory", "memory.limit_in_bytes"))
  if (!is.null(v1_usage)) writeLines(as.character(v1_usage), file.path(root, "memory", "memory.usage_in_bytes"))
  root
}

fake_meminfo <- function(available_kb = 1386128) {
  path <- tempfile("meminfo")
  writeLines(c(
    "MemTotal:        2028004 kB",
    "MemFree:          123456 kB",
    paste0("MemAvailable:    ", available_kb, " kB")
  ), path)
  path
}

test_that("prefers the cgroup v2 limit over the host's meminfo", {
  # The exact numbers a 512 MB container reported on this machine. MemAvailable claimed
  # 1.32 GB — 2.6x the real allowance — which is the whole reason meminfo is last.
  root <- fake_cgroup(v2_max = 536870912, v2_current = 1048576)

  p <- probe_memory(root, fake_meminfo())

  expect_equal(p$source, "cgroup-v2")
  expect_equal(p$limit_bytes, 536870912)
  expect_equal(p$available_bytes, 536870912 - 1048576)
})

test_that("subtracts what is already resident", {
  root <- fake_cgroup(v2_max = 1000, v2_current = 250)

  expect_equal(probe_memory(root, fake_meminfo())$available_bytes, 750)
})

test_that("falls through when cgroup v2 says max", {
  root <- fake_cgroup(v2_max = "max")

  p <- probe_memory(root, fake_meminfo(available_kb = 2000))

  expect_equal(p$source, "meminfo")
  expect_equal(p$available_bytes, 2000 * 1024)
})

test_that("reads cgroup v1 when v2 is absent", {
  root <- fake_cgroup(v1_limit = 268435456, v1_usage = 4194304)

  p <- probe_memory(root, fake_meminfo())

  expect_equal(p$source, "cgroup-v1")
  expect_equal(p$available_bytes, 268435456 - 4194304)
})

test_that("treats the v1 unlimited sentinel as no limit, not a huge one", {
  # PAGE_COUNTER_MAX. Taken literally this is 8 exabytes of headroom.
  root <- fake_cgroup(v1_limit = 9223372036854771712)

  p <- probe_memory(root, fake_meminfo(available_kb = 4096))

  expect_equal(p$source, "meminfo")
  expect_equal(p$available_bytes, 4096 * 1024)
})

test_that("falls back to meminfo when no cgroup files exist at all", {
  root <- fake_cgroup()

  p <- probe_memory(root, fake_meminfo(available_kb = 900))

  expect_equal(p$source, "meminfo")
  expect_equal(p$available_bytes, 900 * 1024)
})

test_that("treats a malformed limit as absent rather than crashing", {
  root <- fake_cgroup(v2_max = "not-a-number")

  p <- probe_memory(root, fake_meminfo(available_kb = 700))

  expect_equal(p$source, "meminfo")
  expect_equal(p$available_bytes, 700 * 1024)
})

test_that("tolerates a missing memory.current", {
  root <- fake_cgroup(v2_max = 2048)

  p <- probe_memory(root, fake_meminfo())

  expect_equal(p$available_bytes, 2048)
  expect_equal(p$used_bytes, 0)
})

test_that("returns a conservative floor when every source fails", {
  p <- probe_memory(fake_cgroup(), "/nonexistent/meminfo")

  expect_equal(p$source, "unknown")
  expect_gt(p$available_bytes, 0)
})

test_that("never throws on a meminfo without MemAvailable", {
  path <- tempfile("meminfo")
  writeLines(c("MemTotal: 100 kB", "MemFree: 50 kB"), path)

  p <- probe_memory(fake_cgroup(), path)

  expect_equal(p$source, "unknown")
})

test_that("usable_bytes applies the caller's safety factor", {
  root <- fake_cgroup(v2_max = 1000, v2_current = 0)
  p <- probe_memory(root, fake_meminfo())

  expect_equal(usable_bytes(p, safety = 0.7), 700)
  expect_equal(usable_bytes(p, safety = 0.5), 500)
})

test_that("usable_bytes defaults to a margin rather than the whole allowance", {
  root <- fake_cgroup(v2_max = 1000, v2_current = 0)

  # Peak RSS during shading is not steady-state; the default must leave headroom.
  expect_lt(usable_bytes(probe_memory(root, fake_meminfo())), 1000)
})

cat("\nmemory.R: all tests passed\n")
