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

#' Derive the offered quality levels from measured capacity.
#'
#' Three bounds, smallest wins:
#'   usable memory / bytes-per-pixel   — what will not be OOM-killed
#'   max_texture_px^2                  — the output is a WebGL texture; rendering past
#'                                       what the client can upload is wasted work
#'   source_pixels                     — shading beyond the heightmap's own grid invents
#'                                       detail that is not in the data
#'
#' `high` is deliberately below the maximum so the default leaves headroom.
derive_ladder <- function(usable_bytes, bytes_per_pixel, source_pixels,
                          max_texture_px = 4096) {
  if (!is.finite(bytes_per_pixel) || bytes_per_pixel <= 0) {
    stop("derive_ladder: bytes_per_pixel must be a positive measurement")
  }

  by_memory <- usable_bytes / bytes_per_pixel
  by_texture <- max_texture_px^2
  ceiling_px <- min(by_memory, by_texture, source_pixels)

  fractions <- c(low = 0.15, mid = 0.3, high = 0.5, very_high = 0.75, crazy = 1.0)
  levels <- lapply(names(fractions), function(name) {
    px <- ceiling_px * fractions[[name]]
    list(
      pixels = px,
      # Square-equivalent edge, which is what max_edge takes.
      max_edge = floor(sqrt(px)),
      fraction = fractions[[name]]
    )
  })
  names(levels) <- names(fractions)

  list(
    ceiling_pixels = ceiling_px,
    bound_by = c("memory", "texture", "source")[which.min(c(by_memory, by_texture, source_pixels))],
    levels = levels
  )
}
