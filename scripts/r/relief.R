# Rayshader relief, as a function of a heightmap.
#
# The predecessor (scripts/render_map.R) took a bounding box and a Mapbox token, then
# downloaded tiles, mosaicked, reprojected and cropped before shading anything. All of
# that is gone: the app already chose the extent and already filtered the elevations, so
# re-deriving them here was a second computation that had to agree with the first, and
# quietly did not — shading built from raw heights while the mesh was displaced from
# filtered ones.
#
# What remains is the part that produces the picture, with every stage timed so the
# quality ladder can be built from measurements instead of guesses.

suppressPackageStartupMessages({
  library(rayshader)
  library(png)
})

#' Knobs the quality ladder moves. Defaults are the current look at full detail.
#'
#' `cores` defaults to 1 on purpose. ray_shade and ambient_shade read options("cores")
#' and fall back to parallel::detectCores(), so leaving it unset hands the render every
#' core on the machine. On a host shared with other stacks the safe default is the quiet
#' one; parallelism is something the caller opts into.
relief_params <- function(max_edge = 0,
                          texture = "imhof1",
                          height_alpha = 0.5,
                          ray_maxsearch = 300,
                          ray_sunaltitude = 45,
                          ray_sunangle = 315,
                          ambient = TRUE,
                          ambient_sunbreaks = 24,
                          cores = 1) {
  list(
    max_edge = max_edge,
    texture = texture,
    height_alpha = height_alpha,
    ray_maxsearch = ray_maxsearch,
    ray_sunaltitude = ray_sunaltitude,
    ray_sunangle = ray_sunangle,
    ambient = ambient,
    ambient_sunbreaks = ambient_sunbreaks,
    cores = cores
  )
}

#' Shade a heightmap into a relief PNG.
#'
#' @param mat elevations in metres, already in rayshader's [x, y] orientation (doc 20)
#' @param meta the heightmap sidecar; `metersPerPixel` becomes zscale
#' @param params see relief_params()
#' @param out_path where to write the PNG
#' @param on_stage optional function(stage_name, completed_timings), called as each stage
#'   BEGINS. This is how doc 28 reports progress while a render runs. It is an argument
#'   rather than a relief_params() field on purpose: every field of relief_params() is
#'   classified by the cache key (doc 26), and a callback does not change a pixel.
#' @return list(path, dims = c(nx, ny), timings = named list of seconds)
render_relief <- function(mat, meta, params = relief_params(), out_path, on_stage = NULL) {
  if (is.null(meta$metersPerPixel) || !is.finite(meta$metersPerPixel)) {
    stop("relief: meta$metersPerPixel is required — zscale would otherwise be arbitrary")
  }

  # Restore whatever the caller had, even if a stage throws.
  previous_cores <- options("cores")[[1]]
  options(cores = params$cores)
  on.exit(options(cores = previous_cores), add = TRUE)

  zscale <- meta$metersPerPixel
  timings <- list()
  started <- proc.time()[["elapsed"]]

  timed <- function(name, expr) {
    if (is.function(on_stage)) on_stage(name, timings)
    t0 <- proc.time()[["elapsed"]]
    value <- force(expr)
    timings[[name]] <<- proc.time()[["elapsed"]] - t0
    value
  }

  mat <- timed("resize", downsample_to(mat, params$max_edge))

  shaded <- timed("sphere_shade", sphere_shade(mat, texture = params$texture, zscale = zscale))

  shaded <- timed("height_overlay", add_overlay(
    shaded, height_shade(mat),
    alphalayer = params$height_alpha
  ))

  shaded <- timed("ray_shade", add_shadow(
    shaded,
    ray_shade(
      mat,
      zscale = zscale,
      maxsearch = params$ray_maxsearch,
      sunaltitude = params$ray_sunaltitude,
      sunangle = params$ray_sunangle,
      multicore = params$cores > 1,
      progbar = FALSE
    ),
    0.5
  ))

  # The expensive one, and therefore the first thing a cheap level drops.
  if (isTRUE(params$ambient)) {
    shaded <- timed("ambient_shade", add_shadow(
      shaded,
      ambient_shade(
        mat,
        zscale = zscale,
        sunbreaks = params$ambient_sunbreaks,
        multicore = params$cores > 1,
        progbar = FALSE
      ),
      0
    ))
  }

  timed("save", save_png(to_image_orientation(shaded), out_path))

  timings$total <- proc.time()[["elapsed"]] - started

  list(path = out_path, dims = c(nrow(mat), ncol(mat)), timings = timings)
}

#' Shrink so the longest axis is at most `max_edge`, preserving aspect.
#'
#' Never upsamples: shading beyond the heightmap's own grid invents detail that is not
#' in the data. `max_edge` of 0 (or larger than the source) is a no-op.
downsample_to <- function(mat, max_edge) {
  if (is.null(max_edge) || !is.finite(max_edge) || max_edge <= 0) return(mat)
  longest <- max(nrow(mat), ncol(mat))
  if (longest <= max_edge) return(mat)
  rayshader::resize_matrix(mat, scale = max_edge / longest)
}
