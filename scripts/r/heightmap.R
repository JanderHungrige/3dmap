# Read the app's filtered heightmap.
#
# The renderer no longer fetches Mapbox tiles or derives its own extent — it is handed
# the exact array the terrain mesh is displaced from, so shading and geometry cannot
# disagree and there is only one projection/crop computation in the system.
#
# Wire format (see .mdd/docs/20-heightmap-codec.md):
#   RGBA PNG, elevations packed high-byte-in-red / low-byte-in-green, blue reserved,
#   alpha opaque. Row 0 is north. A JSON sidecar carries the affine mapping back to
#   metres plus metersPerPixel, without which zscale would be arbitrary.

suppressPackageStartupMessages({
  library(png)
  library(jsonlite)
})

#' Decode a packed heightmap into metres, in rayshader's orientation.
#'
#' Returns `mat` already transposed and flipped, so the render script does not repeat
#' the conversion `render_map.R:124-126` used to do inline — one place to get it wrong
#' instead of two.
#'
#' @return list(mat = numeric matrix, meta = list)
read_heightmap_png <- function(png_path, meta_path) {
  if (!file.exists(png_path)) stop("heightmap: png not found: ", png_path)
  if (!file.exists(meta_path)) stop("heightmap: meta not found: ", meta_path)

  meta <- jsonlite::fromJSON(meta_path)

  for (field in c("width", "height", "minElevation", "scale", "metersPerPixel")) {
    if (is.null(meta[[field]]) || !is.finite(meta[[field]])) {
      stop("heightmap: meta is missing or has a non-finite '", field, "'")
    }
  }

  img <- png::readPNG(png_path)
  if (length(dim(img)) != 3 || dim(img)[3] < 2) {
    stop("heightmap: expected an RGB(A) png, got dims ", paste(dim(img), collapse = "x"))
  }

  # readPNG yields [row, col, channel] doubles in 0..1; recover the original bytes.
  # Rebuild as an explicit matrix: `img[, , 1]` drops to a plain vector when the image
  # is a single row or column, and every dimension check downstream then compares
  # against NULL.
  rows <- dim(img)[1]
  cols <- dim(img)[2]
  hi <- matrix(round(img[, , 1] * 255), nrow = rows, ncol = cols)
  lo <- matrix(round(img[, , 2] * 255), nrow = rows, ncol = cols)

  if (nrow(hi) != meta$height || ncol(hi) != meta$width) {
    stop(
      "heightmap: png is ", nrow(hi), "x", ncol(hi),
      " but meta says ", meta$height, "x", meta$width
    )
  }

  elev <- (hi * 256 + lo) * meta$scale + meta$minElevation

  list(mat = to_rayshader_orientation(elev), meta = meta)
}

#' Row-major, north-first image indexing -> rayshader's [x, y] convention.
#'
#' rayshader reads a matrix as [column = west-east, row = south-north], which is the
#' transpose of an image plus a vertical flip. Getting this wrong produces a relief that
#' looks entirely plausible and is mirrored — the failure mode the initiative doc calls
#' out as most likely to ship by accident.
to_rayshader_orientation <- function(elev) {
  m <- t(elev)
  m[, ncol(m):1, drop = FALSE]
}

#' rayshader's shaded array -> a png whose first row is north again.
#'
#' Measured, not reasoned about (doc 34): a north-west plateau in the heightmap came back
#' in the *south*-west of the saved png, with the east-west axis correct. `save_png`
#' writes rayshader's `[x, y]` array with y running down the image, so north — which
#' `to_rayshader_orientation` deliberately moved to the high y index — lands at the
#' bottom.
#'
#' Undoing it here keeps the service's contract symmetric and checkable: hand it a
#' heightmap with row 0 = north and the png you get back has row 0 = north. Correcting it
#' on the consumer instead (a `flipY` on the three.js texture) would leave the service
#' emitting upside-down maps for every other reader.
#'
#' Note the shape: by the time `sphere_shade` has run, the array is a plain **image**
#' array — `[row, col, channel]`, rows running north-south — not rayshader's `[x, y]`
#' matrix. That is why the flip is on the *first* dimension. Flipping the second was
#' tried first, on the assumption that the `[x, y]` convention survived into the shade,
#' and it mirrored the map east-west instead; the fixture caught that too.
to_image_orientation <- function(shaded) {
  d <- dim(shaded)
  if (length(d) == 3) {
    shaded[d[1]:1, , , drop = FALSE]
  } else {
    shaded[d[1]:1, , drop = FALSE]
  }
}
