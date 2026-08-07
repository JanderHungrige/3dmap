# How much memory this process may actually use.
#
# The quality ladder is derived from available memory at runtime rather than hardcoded,
# so that moving to a different box changes the levels on offer instead of producing an
# OOM kill. This is the measurement half of that.
#
# /proc/meminfo is deliberately the LAST resort. Inside a container it reports the host's
# memory: measured in a 512 MB container on this machine, MemAvailable said 1.32 GB —
# 2.6x the cgroup limit. A planner trusting it schedules a render the kernel then kills
# with no R error, no stack and nothing in the log.

CGROUP_V2_MAX <- "memory.max"
CGROUP_V2_CURRENT <- "memory.current"
CGROUP_V1_LIMIT <- file.path("memory", "memory.limit_in_bytes")
CGROUP_V1_USAGE <- file.path("memory", "memory.usage_in_bytes")

# cgroup v1 spells "unlimited" as PAGE_COUNTER_MAX, which varies with page size across
# kernels. Anything past a petabyte is a sentinel rather than a real allowance.
UNLIMITED_THRESHOLD <- 2^50

#' Read a whole file, or NULL if it is missing or unreadable.
read_first_line <- function(path) {
  if (!file.exists(path)) return(NULL)
  out <- tryCatch(readLines(path, n = 1, warn = FALSE), error = function(e) NULL)
  if (is.null(out) || length(out) == 0) return(NULL)
  trimws(out[1])
}

#' Parse a byte count, treating "max" and the v1 sentinel as unlimited (NULL).
parse_bytes <- function(text) {
  if (is.null(text) || text == "" || text == "max") return(NULL)
  value <- suppressWarnings(as.numeric(text))
  if (is.na(value) || value <= 0) return(NULL)
  if (value >= UNLIMITED_THRESHOLD) return(NULL)
  value
}

#' Available memory, from the most authoritative source that answers.
#'
#' @return list(limit_bytes, used_bytes, available_bytes, source)
#'   `source` is one of "cgroup-v2", "cgroup-v1", "meminfo", "unknown" — reported so the
#'   caller can say how it knows. Seeing "meminfo" on a box you believed was
#'   containerised is the finding, not a detail.
probe_memory <- function(cgroup_root = "/sys/fs/cgroup", meminfo_path = "/proc/meminfo") {
  v2 <- parse_bytes(read_first_line(file.path(cgroup_root, CGROUP_V2_MAX)))
  if (!is.null(v2)) {
    used <- parse_bytes(read_first_line(file.path(cgroup_root, CGROUP_V2_CURRENT)))
    return(build_probe(v2, used, "cgroup-v2"))
  }

  v1 <- parse_bytes(read_first_line(file.path(cgroup_root, CGROUP_V1_LIMIT)))
  if (!is.null(v1)) {
    used <- parse_bytes(read_first_line(file.path(cgroup_root, CGROUP_V1_USAGE)))
    return(build_probe(v1, used, "cgroup-v1"))
  }

  available <- parse_meminfo_available(meminfo_path)
  if (!is.null(available)) {
    return(list(
      limit_bytes = NA_real_,
      used_bytes = NA_real_,
      available_bytes = available,
      source = "meminfo"
    ))
  }

  # Everything failed. Report a conservative floor and say so, rather than throwing and
  # taking the service down over a capacity hint.
  list(
    limit_bytes = NA_real_,
    used_bytes = NA_real_,
    available_bytes = 512 * 1024^2,
    source = "unknown"
  )
}

build_probe <- function(limit, used, source) {
  used_value <- if (is.null(used)) 0 else used
  list(
    limit_bytes = limit,
    used_bytes = used_value,
    # Already-resident R, its packages and the heightmap come off the top.
    available_bytes = max(limit - used_value, 0),
    source = source
  )
}

parse_meminfo_available <- function(meminfo_path) {
  if (!file.exists(meminfo_path)) return(NULL)
  lines <- tryCatch(readLines(meminfo_path, warn = FALSE), error = function(e) NULL)
  if (is.null(lines)) return(NULL)
  hit <- grep("^MemAvailable:", lines, value = TRUE)
  if (length(hit) == 0) return(NULL)
  kb <- suppressWarnings(as.numeric(gsub("[^0-9]", "", hit[1])))
  if (is.na(kb) || kb <= 0) return(NULL)
  kb * 1024
}

#' What a render may plan to use.
#'
#' The safety factor lives here rather than in probe_memory because peak RSS during
#' shading is not steady-state usage, and being wrong costs a killed job rather than a
#' slow one.
usable_bytes <- function(probe, safety = 0.7) {
  if (!is.finite(probe$available_bytes)) return(0)
  max(probe$available_bytes * safety, 0)
}
