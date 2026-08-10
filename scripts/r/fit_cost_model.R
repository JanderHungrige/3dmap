# Fit the cost model the quality ladder is derived from.
#
# Two constants, from measured runs rather than intuition:
#   bytes per pixel   — how peak memory grows with the matrix
#   seconds per pixel — per stage, because ray_shade scales with maxsearch and
#                       ambient_shade with its sample count, so one aggregate would
#                       predict neither
#
# Both are fitted with an intercept (R itself, packages and the loaded heightmap are
# resident before shading starts) and reported with residuals. A model nobody checked is
# a guess with extra steps.

#' Least squares through (x, y) with an intercept, plus a residual summary.
#'
#' Hand-rolled rather than lm() so the renderer image needs no extra packages and the
#' arithmetic is visible.
fit_linear <- function(x, y) {
  ok <- is.finite(x) & is.finite(y)
  x <- x[ok]
  y <- y[ok]
  n <- length(x)
  if (n == 0) return(list(slope = NA_real_, intercept = NA_real_, residual_pct = NA_real_, n = 0))
  if (n == 1) return(list(slope = y[1] / x[1], intercept = 0, residual_pct = 0, n = 1))

  mx <- mean(x)
  my <- mean(y)
  denom <- sum((x - mx)^2)
  slope <- if (denom == 0) 0 else sum((x - mx) * (y - my)) / denom
  intercept <- my - slope * mx

  predicted <- intercept + slope * x
  # Relative error against the mean, so it is comparable across stages.
  residual_pct <- if (my == 0) 0 else 100 * sqrt(mean((y - predicted)^2)) / abs(my)

  list(slope = slope, intercept = intercept, residual_pct = residual_pct, n = n)
}

#' Fit memory and per-stage timing models from a list of runs.
#'
#' @param runs list of list(pixels, peak_bytes, timings = named list)
fit_cost_model <- function(runs) {
  ok <- Filter(function(r) isTRUE(r$ok), runs)
  if (length(ok) == 0) stop("fit_cost_model: no successful runs to fit")

  pixels <- vapply(ok, function(r) as.numeric(r$pixels), numeric(1))
  peak <- vapply(ok, function(r) as.numeric(r$peak_bytes), numeric(1))

  memory_fit <- fit_linear(pixels, peak)

  stages <- unique(unlist(lapply(ok, function(r) names(r$timings))))
  stages <- setdiff(stages, "total")

  seconds <- list()
  for (stage in stages) {
    y <- vapply(ok, function(r) {
      v <- r$timings[[stage]]
      if (is.null(v)) NA_real_ else as.numeric(v)
    }, numeric(1))
    if (all(is.na(y))) next
    seconds[[stage]] <- fit_linear(pixels, y)
  }

  total <- fit_linear(pixels, vapply(ok, function(r) as.numeric(r$timings$total), numeric(1)))

  list(
    bytes_per_pixel = memory_fit,
    seconds_per_pixel = seconds,
    seconds_total = total,
    runs_fitted = length(ok),
    runs_failed = length(runs) - length(ok)
  )
}

LADDER_FRACTIONS <- c(low = 0.15, mid = 0.3, high = 0.5, very_high = 0.75, crazy = 1.0)
LADDER_DEFAULT_LEVEL <- "high"

#' The five levels as fractions of a ceiling, each with a predicted duration.
#'
#' `estimated_seconds` is NA when the timing constant was never measured. That is the
#' honest answer and callers must render it as unknown — a confident zero would read as
#' "instant".
ladder_levels <- function(ceiling_px, seconds_per_pixel, seconds_intercept) {
  levels <- lapply(names(LADDER_FRACTIONS), function(name) {
    px <- ceiling_px * LADDER_FRACTIONS[[name]]
    list(
      pixels = px,
      # Square-equivalent edge, which is what max_edge takes.
      max_edge = floor(sqrt(px)),
      fraction = LADDER_FRACTIONS[[name]],
      estimated_seconds = seconds_intercept + seconds_per_pixel * px
    )
  })
  names(levels) <- names(LADDER_FRACTIONS)
  levels
}

#' Derive the offered quality levels from measured capacity.
#'
#' Three bounds, smallest wins:
#'   shading memory / bytes-per-pixel  — what will not be OOM-killed
#'   max_texture_px^2                  — the output is a WebGL texture; rendering past
#'                                       what the client can upload is wasted work
#'   source_pixels                     — shading beyond the heightmap's own grid invents
#'                                       detail that is not in the data
#'
#' `memory_intercept_bytes` is required rather than defaulted, and that is deliberate.
#' The fitted model is `peak = intercept + bytes_per_pixel * pixels`; the intercept is R,
#' its packages and the loaded heightmap, all resident before a single pixel is shaded.
#' Dividing the whole allowance by bytes-per-pixel spends that footprint on pixels a
#' second time, and overstates the safe size by ~22-37% at the container limits this
#' renderer actually runs under. A default of 0 would let a caller reintroduce the bug by
#' omission, so there is none.
#'
#' `high` is deliberately below the maximum so the default leaves headroom.
derive_ladder <- function(usable_bytes, bytes_per_pixel, source_pixels,
                          memory_intercept_bytes,
                          max_texture_px = 4096,
                          seconds_per_pixel = NA_real_,
                          seconds_intercept = 0,
                          min_edge = 64) {
  if (!is.finite(bytes_per_pixel) || bytes_per_pixel <= 0) {
    stop("derive_ladder: bytes_per_pixel must be a positive measurement")
  }
  if (!is.finite(memory_intercept_bytes) || memory_intercept_bytes < 0) {
    stop("derive_ladder: memory_intercept_bytes must be a non-negative measurement")
  }

  shading_bytes <- max(usable_bytes - memory_intercept_bytes, 0)
  if (shading_bytes <= 0) {
    stop(sprintf(
      "derive_ladder: no memory left to shade — the %.0f MB baseline exceeds the %.0f MB allowance",
      memory_intercept_bytes / 1e6, usable_bytes / 1e6
    ))
  }

  bounds <- c(
    memory = shading_bytes / bytes_per_pixel,
    texture = max_texture_px^2,
    source = source_pixels
  )
  ceiling_px <- min(bounds)
  levels <- ladder_levels(ceiling_px, seconds_per_pixel, seconds_intercept)

  if (levels$low$max_edge < min_edge) {
    stop(sprintf(
      "derive_ladder: smallest level is %d px, below the minimum usable edge of %d px",
      levels$low$max_edge, min_edge
    ))
  }

  list(
    ceiling_pixels = ceiling_px,
    bound_by = names(bounds)[which.min(bounds)],
    default_level = LADDER_DEFAULT_LEVEL,
    levels = levels,
    budget = list(
      usable_bytes = usable_bytes,
      memory_intercept_bytes = memory_intercept_bytes,
      shading_bytes = shading_bytes,
      max_texture_px = max_texture_px,
      source_pixels = source_pixels
    ),
    # Carried so a ladder computed from a coefficient fitted on another box is
    # inspectable where it is used, not only in the calibration report.
    constants = list(
      bytes_per_pixel = bytes_per_pixel,
      seconds_per_pixel = seconds_per_pixel,
      seconds_intercept = seconds_intercept
    )
  )
}
