# The relief cache (doc 26).
#
# A flat directory of PNGs named for their key. The cache itself is trivial; the key is
# the feature. Anything that changes the output pixels and is not in the key ships a
# silently wrong image, and a shaded relief is exactly the kind of picture that looks
# plausible when it is wrong — so the enumeration below is closed and enforced rather
# than maintained by good intentions.

suppressPackageStartupMessages(library(digest))

CACHE_KEY_VERSION <- "v1"

# Every field of relief_params() appears in exactly one of these two vectors. A field in
# neither is an error at key time — see cache_key().
CACHE_KEY_PARAMS <- c(
  "max_edge", "texture", "height_alpha",
  "ray_maxsearch", "ray_sunaltitude", "ray_sunangle",
  "ambient", "ambient_sunbreaks"
)
# cores is parallelism, not geometry: ray_shade and ambient_shade split rows across
# workers and recombine them, so the per-pixel result does not depend on how many did the
# work. Keying on it would miss the cache every time the service changed its concurrency.
# test_cache_cores.R proves this by rendering the same input at 1 and 2 cores.
CACHE_EXCLUDED_PARAMS <- c("cores")

# Sidecar fields that reach a pixel. width/height are implied by the PNG too, but a
# disagreeing sidecar is a different render, not the same one.
CACHE_KEY_META <- c(
  "width", "height", "minElevation", "scale", "metersPerPixel", "renderVersion"
)

CACHE_DEFAULT_CAP <- 2 * 1024^3
CACHE_KEY_PATTERN <- "^[0-9a-f]{64}$"
CACHE_ENTRY_PATTERN <- "^[0-9a-f]{64}\\.png$"
CACHE_TEMP_PREFIX <- ".tmp-"
CACHE_TEMP_TTL <- 3600

# --- the key ---------------------------------------------------------------------------

#' Render one value into the canonical string, unambiguously.
#'
#' %.17g rather than as.character(): full double precision, and free of the locale and
#' options() sensitivity that makes as.character() a poor basis for a hash. Logicals stay
#' TRUE/FALSE so a future numeric field cannot alias an existing boolean.
canonical_value <- function(x) {
  if (is.null(x) || length(x) != 1) {
    stop("cache_key: every keyed field must be a single value")
  }
  if (is.logical(x)) return(if (isTRUE(x)) "TRUE" else "FALSE")
  if (is.numeric(x)) return(sprintf("%.17g", as.numeric(x)))
  as.character(x)
}

#' The cache key for one render: sha256 over the heightmap bytes and every keyed input.
#'
#' @param heightmap_path the 16-bit PNG the render will shade
#' @param meta its sidecar (doc 20)
#' @param params relief_params()
cache_key <- function(heightmap_path, meta, params) {
  unclassified <- setdiff(names(params), c(CACHE_KEY_PARAMS, CACHE_EXCLUDED_PARAMS))
  if (length(unclassified) > 0) {
    stop(sprintf(paste0(
      "cache_key: unclassified render parameter(s): %s\n",
      "  Add to CACHE_KEY_PARAMS if it changes the output pixels,\n",
      "  or to CACHE_EXCLUDED_PARAMS if it does not."
    ), paste(unclassified, collapse = ", ")))
  }

  missing_params <- setdiff(CACHE_KEY_PARAMS, names(params))
  if (length(missing_params) > 0) {
    stop(sprintf("cache_key: missing render parameter(s): %s",
                 paste(missing_params, collapse = ", ")))
  }
  missing_meta <- setdiff(CACHE_KEY_META, names(meta))
  if (length(missing_meta) > 0) {
    stop(sprintf("cache_key: missing sidecar field(s): %s",
                 paste(missing_meta, collapse = ", ")))
  }
  if (!file.exists(heightmap_path)) {
    stop(sprintf("cache_key: heightmap does not exist: %s", heightmap_path))
  }

  parts <- c(
    paste0("format=", CACHE_KEY_VERSION),
    paste0("heightmap=", digest(file = heightmap_path, algo = "sha256")),
    vapply(CACHE_KEY_META,
           function(f) paste0("meta.", f, "=", canonical_value(meta[[f]])), character(1)),
    vapply(CACHE_KEY_PARAMS,
           function(f) paste0("param.", f, "=", canonical_value(params[[f]])), character(1))
  )

  # Radix sort is locale-independent; the default method is not, and a cache key that
  # changes with LC_COLLATE would invalidate the whole volume on a locale change.
  digest(paste(sort(parts, method = "radix"), collapse = "\n"),
         algo = "sha256", serialize = FALSE)
}

# --- storage ----------------------------------------------------------------------------

#' Keys are hex sha256 by construction. Re-checking here keeps the no-path-traversal
#' guarantee local to the cache rather than spread across every caller.
assert_cache_key <- function(key) {
  if (!is.character(key) || length(key) != 1 || !grepl(CACHE_KEY_PATTERN, key)) {
    stop(sprintf("cache: %s is not a valid cache key (expected 64 lowercase hex characters)",
                 encodeString(as.character(key)[1], quote = "'")))
  }
  invisible(key)
}

cache_entry_path <- function(root, key) file.path(root, paste0(key, ".png"))

#' The configured cap, from the environment, falling back to 2 GB.
cache_cap_bytes <- function() {
  value <- suppressWarnings(as.numeric(Sys.getenv("RELIEF_CACHE_MAX_BYTES", unset = "")))
  if (is.na(value) || value <= 0) return(CACHE_DEFAULT_CAP)
  value
}

#' The cached PNG for a key, or NULL.
#'
#' A hit refreshes the file's mtime, which is what makes eviction least-recently-*used*
#' rather than least-recently-written. A missing root returns NULL: an unmounted cache
#' degrades to no caching, never to a crash.
cache_get <- function(root, key) {
  assert_cache_key(key)
  path <- cache_entry_path(root, key)
  if (!file.exists(path)) return(NULL)
  Sys.setFileTime(path, Sys.time())
  path
}

#' Store a rendered PNG under a key, atomically, then hold the cap.
#'
#' Copy to a temp name in the same directory and rename. Rename is atomic within a
#' filesystem, so a render killed mid-write leaves a .tmp- file that no lookup can match,
#' rather than a truncated PNG that reads as a hit.
cache_put <- function(root, key, src_path, cap_bytes = cache_cap_bytes(),
                      temp_ttl_seconds = CACHE_TEMP_TTL) {
  assert_cache_key(key)
  if (!file.exists(src_path)) {
    stop(sprintf("cache_put: nothing to store, %s does not exist", src_path))
  }
  dir.create(root, recursive = TRUE, showWarnings = FALSE)

  tmp <- file.path(root, sprintf("%s%s-%d-%d", CACHE_TEMP_PREFIX, key,
                                 Sys.getpid(), sample.int(1e6, 1)))
  if (!file.copy(src_path, tmp, overwrite = TRUE)) {
    stop(sprintf("cache_put: could not write into %s", root))
  }
  dest <- cache_entry_path(root, key)
  if (!file.rename(tmp, dest)) {
    unlink(tmp)
    stop(sprintf("cache_put: could not commit %s", dest))
  }

  cache_sweep(root, cap_bytes, temp_ttl_seconds)
  dest
}

# --- eviction -----------------------------------------------------------------------------

#' Complete entries only — never a temp file, never anything else in the directory.
cache_entries <- function(root) {
  if (!dir.exists(root)) {
    return(data.frame(path = character(0), size = numeric(0), mtime = numeric(0)))
  }
  names <- list.files(root, all.files = TRUE, no.. = TRUE)
  names <- names[grepl(CACHE_ENTRY_PATTERN, names)]
  if (length(names) == 0) {
    return(data.frame(path = character(0), size = numeric(0), mtime = numeric(0)))
  }
  paths <- file.path(root, names)
  info <- file.info(paths)
  data.frame(path = paths, size = as.numeric(info$size),
             mtime = as.numeric(info$mtime), stringsAsFactors = FALSE)
}

cache_temp_files <- function(root) {
  if (!dir.exists(root)) return(character(0))
  names <- list.files(root, all.files = TRUE, no.. = TRUE)
  file.path(root, names[startsWith(names, CACHE_TEMP_PREFIX)])
}

#' Delete temp files left by a render that died. Anything younger than the TTL may still
#' belong to a render currently in flight, so it is left alone.
reap_stale_temp <- function(root, temp_ttl_seconds) {
  paths <- cache_temp_files(root)
  if (length(paths) == 0) return(invisible(0))
  ages <- as.numeric(Sys.time()) - as.numeric(file.info(paths)$mtime)
  stale <- paths[is.finite(ages) & ages > temp_ttl_seconds]
  unlink(stale)
  invisible(length(stale))
}

#' Evict least-recently-used entries until the directory fits the cap.
#'
#' The last remaining entry is never evicted. A single render larger than the whole cap
#' would otherwise be deleted the instant it was stored, leaving an empty cache and no
#' result — strictly worse than being briefly over budget.
cache_sweep <- function(root, cap_bytes = cache_cap_bytes(),
                        temp_ttl_seconds = CACHE_TEMP_TTL) {
  reap_stale_temp(root, temp_ttl_seconds)

  info <- cache_entries(root)
  bytes_before <- sum(info$size)
  evicted <- 0

  if (is.finite(cap_bytes) && nrow(info) > 1 && bytes_before > cap_bytes) {
    total <- bytes_before
    for (i in order(info$mtime)) {
      if (total <= cap_bytes || (nrow(info) - evicted) <= 1) break
      unlink(info$path[i])
      total <- total - info$size[i]
      evicted <- evicted + 1
    }
  }

  list(evicted = evicted, bytes_before = bytes_before,
       bytes_after = sum(cache_entries(root)$size))
}

#' What is in the cache right now — entries and the residue of dead renders, separately.
cache_stats <- function(root) {
  info <- cache_entries(root)
  temp <- cache_temp_files(root)
  temp_bytes <- if (length(temp) == 0) 0 else sum(as.numeric(file.info(temp)$size))
  list(entries = nrow(info), bytes = sum(info$size),
       temp_files = length(temp), temp_bytes = temp_bytes)
}
