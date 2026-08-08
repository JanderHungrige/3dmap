# Request validation for the relief service (doc 27).
#
# Split out of service.R to keep both files inside the project's 300-line limit, and
# because these are the parts with the most to say: every function here exists to turn
# attacker-controlled input into either a trusted value or a 4xx, before any render is
# queued. Nothing here shades anything.
#
# Sourced by service.R, which supplies ok_response/fail_response and the constants.

#' Coerce an untrusted query value into a number in range.
#'
#' Anything absent, unparseable, non-finite or non-positive falls back to the default
#' rather than clamping to the floor: a client sending "-1" means "I do not know", and
#' clamping that to the minimum would make the smallest possible limit bind.
clamp_query <- function(value, lo, hi, default) {
  n <- suppressWarnings(as.numeric(value %||% NA)[1])
  if (is.na(n) || !is.finite(n) || n <= 0) return(default)
  min(max(n, lo), hi)
}

#' Read a PNG's IHDR without decoding it.
#'
#' Decoding a 1511x1623 heightmap to check its dimensions would allocate ~80 MB on the
#' HTTP thread, which is exactly the thread that must stay responsive. The header is 33
#' bytes in.
png_header <- function(path) {
  con <- file(path, "rb")
  on.exit(close(con), add = TRUE)
  signature <- readBin(con, "raw", 8)
  expected <- as.raw(c(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))
  if (length(signature) < 8 || !identical(signature, expected)) return(NULL)

  readBin(con, "raw", 4) # IHDR chunk length
  if (!identical(rawToChar(readBin(con, "raw", 4)), "IHDR")) return(NULL)
  be32 <- function() sum(as.integer(readBin(con, "raw", 4)) * c(2^24, 2^16, 2^8, 1))
  list(width = be32(), height = be32(),
       bit_depth = as.integer(readBin(con, "raw", 1)),
       color_type = as.integer(readBin(con, "raw", 1)))
}

#' Parse and check the sidecar. Returns the meta list, or a failure response.
parse_meta <- function(text) {
  meta <- tryCatch(as.list(fromJSON(text %||% "")), error = function(e) NULL)
  if (!is.list(meta) || length(meta) == 0) {
    return(fail_response(400, "invalid_meta", "the sidecar is not valid JSON"))
  }
  missing <- setdiff(CACHE_KEY_META, names(meta))
  if (length(missing) > 0) {
    return(fail_response(400, "invalid_meta",
                         paste("the sidecar is missing:", paste(missing, collapse = ", "))))
  }
  meta
}

#' Merge supplied params over the defaults, rejecting anything unrecognised.
parse_params <- function(text, max_cores) {
  params <- relief_params()
  if (!is.null(text)) {
    supplied <- tryCatch(as.list(fromJSON(text)), error = function(e) NULL)
    if (!is.list(supplied)) {
      return(fail_response(400, "invalid_params", "params is not valid JSON"))
    }
    unknown <- setdiff(names(supplied), names(params))
    if (length(unknown) > 0) {
      # Silently dropping it would render something other than what was asked for, and
      # cache the result under a key that does not mention it (doc 26).
      return(fail_response(400, "unknown_parameter",
                           paste("unknown render parameter(s):",
                                 paste(unknown, collapse = ", "))))
    }
    params <- utils::modifyList(params, supplied)
  }
  # The box is shared; a client does not get to decide how much of it to take.
  params$cores <- max(1, min(as.numeric(params$cores), max_cores))
  params
}

#' NULL when the upload really is the PNG the sidecar describes.
check_heightmap <- function(path, meta) {
  header <- png_header(path)
  if (is.null(header)) {
    return(fail_response(400, "invalid_heightmap", "the upload is not a png"))
  }
  if (header$width != meta$width || header$height != meta$height) {
    return(fail_response(400, "invalid_heightmap", sprintf(
      "heightmap is %dx%d but the sidecar says %dx%d",
      header$height, header$width, meta$height, meta$width
    )))
  }
  NULL
}

#' NULL when the requested size is within what this box can actually shade.
#'
#' The ladder is the only place the three bounds are reconciled (doc 25). Computing a
#' limit here instead would bypass the memory and texture bounds at once.
#'
#' `min_edge = 1` on purpose. The default 64 encodes "do not *offer* a thumbnail", which
#' is a judgement about a menu; a client that has explicitly asked to shade a small
#' heightmap is asking for something coherent, and refusing it here would reject a valid
#' request for a reason that only applies to /capabilities.
check_max_edge <- function(params, meta, deps) {
  requested <- suppressWarnings(as.numeric(params$max_edge))
  if (!is.finite(requested) || requested <= 0) return(NULL)

  ladder <- tryCatch(
    derive_ladder(
      usable_bytes = deps$usable_bytes_fn(),
      bytes_per_pixel = deps$constants$bytes_per_pixel,
      source_pixels = meta$width * meta$height,
      memory_intercept_bytes = deps$constants$memory_intercept_bytes,
      max_texture_px = TEXTURE_PX_MAX,
      min_edge = 1
    ),
    error = function(e) e
  )
  # A refusal here is not "no opinion" — it means this box cannot shade anything at all,
  # and accepting the render because the check errored is how an OOM gets queued.
  if (inherits(ladder, "error")) {
    return(fail_response(503, "no_capacity", conditionMessage(ladder)))
  }

  ceiling_edge <- ladder$levels$crazy$max_edge
  if (requested > ceiling_edge) {
    return(fail_response(400, "max_edge_too_large", sprintf(
      "max_edge %d exceeds this renderer's ceiling of %d",
      as.integer(requested), as.integer(ceiling_edge)
    )))
  }
  NULL
}

