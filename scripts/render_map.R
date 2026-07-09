
# scripts/render_map.R

# Enforce strict library path isolation to avoid System R pollution
# We check if R_LIBS_USER is set and force .libPaths to ONLY that
lib_path <- Sys.getenv("R_LIBS_USER")
if (lib_path != "") {
  .libPaths(c(lib_path))
}

# Capture all output and errors to a log file for debugging
log_file <- file("rayshader_log.txt", open = "wt")
sink(log_file, type = "output")
sink(log_file, type = "message")

tryCatch({
  
  args <- commandArgs(trailingOnly = TRUE)
  
  if (length(args) < 5) {
    stop("Usage: Rscript render_map.R <minLon> <minLat> <maxLon> <maxLat> <token>")
  }
  
  minLon <- as.numeric(args[1])
  minLat <- as.numeric(args[2])
  maxLon <- as.numeric(args[3])
  maxLat <- as.numeric(args[4])
  token <- args[5]
  
  # Load libraries gracefully
  if (!require("rayshader")) stop("rayshader package not installed")
  if (!require("terra")) stop("terra package not installed")
  if (!require("png")) stop("png package not installed")
  if (!require("base64enc")) stop("base64enc package not installed")
  
  # Helper to identify tile coordinates
  lon2tile <- function(lon, zoom) { floor((lon + 180) / 360 * 2^zoom) }
  lat2tile <- function(lat, zoom) { floor((1 - log(tan(lat * pi / 180) + 1 / cos(lat * pi / 180)) / pi) / 2 * 2^zoom) }
  
  # 1. Download Tiles
  # Calculate zoom to get decent resolution (target ~1600px width)
  diffLon <- maxLon - minLon
  target_px <- 1600
  zoom_float <- log2(target_px * 360 / (diffLon * 512))
  zoom <- floor(zoom_float)
  zoom <- max(min(zoom, 15), 10) 
  
  cat(sprintf("DEBUG: Calculated zoom: %d\n", zoom))
  
  x_min <- lon2tile(minLon, zoom)
  x_max <- lon2tile(maxLon, zoom)
  y_min <- lat2tile(maxLat, zoom) 
  y_max <- lat2tile(minLat, zoom)
  
  cat(sprintf("DEBUG: Tile range X: %d-%d, Y: %d-%d\n", x_min, x_max, y_min, y_max))
  
  tmp_dir <- tempdir()
  r_list <- list()
  
  for (x in x_min:x_max) {
    for (y in y_min:y_max) {
      url <- sprintf("https://api.mapbox.com/v4/mapbox.terrain-rgb/%d/%d/%d@2x.png?access_token=%s", zoom, x, y, token)
      dest <- file.path(tmp_dir, sprintf("tile_%d_%d_%d.png", zoom, x, y))
      
      if (!file.exists(dest)) {
        download.file(url, dest, mode = "wb", quiet = TRUE)
      }
      
      # Load into terra raster
      b <- rast(dest)
      
      # Calculate height: -10000 + ((R * 256 * 256 + G * 256 + B) * 0.1)
      height <- -10000 + ((b[[1]] * 256 * 256 + b[[2]] * 256 + b[[3]]) * 0.1)
      
      # Calculate Web Mercator Extent (EPSG:3857)
      # Earth Radius
      R <- 6378137
      max_extent <- 20037508.34
      
      # Tile size in meters
      tile_size_m <- (2 * max_extent) / (2 ^ zoom)
      
      # X coordinates (West to East)
      # x=0 is -max_extent
      xmin_m <- -max_extent + (x * tile_size_m)
      xmax_m <- -max_extent + ((x + 1) * tile_size_m)
      
      # Y coordinates (North to South, tile 0 is North)
      # y=0 is +max_extent
      ymax_m <- max_extent - (y * tile_size_m)
      ymin_m <- max_extent - ((y + 1) * tile_size_m)
      
      ext(height) <- c(xmin_m, xmax_m, ymin_m, ymax_m)
      crs(height) <- "EPSG:3857"
      
      r_list[[length(r_list) + 1]] <- height
    }
  }
  
  cat(sprintf("DEBUG: Tiles processed: %d\n", length(r_list)))

  # Mosaic using terra - now safe because Mercator tiles have identical resolution
  if (length(r_list) > 1) {
    coll <- sprc(r_list)
    full_raster <- mosaic(coll, fun="mean")
  } else {
    full_raster <- r_list[[1]]
  }
  
  cat(sprintf("DEBUG: Mosaicked raster extent: %s\n", toString(ext(full_raster))))
  
  # Crop to bounding box
  # Convert input Lat/Lon bbox to Web Mercator
  # We can create a lightweight vector to transform
  bbox_pts <- matrix(c(minLon, minLat, maxLon, maxLat), ncol=2, byrow=TRUE)
  v <- vect(bbox_pts, crs="EPSG:4326")
  v_proj <- project(v, "EPSG:3857")
  target_extent <- ext(v_proj)
  
  cropped_raster <- crop(full_raster, target_extent)
  
  cat(sprintf("DEBUG: Cropped raster dims: %d x %d\n", nrow(cropped_raster), ncol(cropped_raster)))
  
  # Convert to matrix
  elmat <- as.matrix(cropped_raster, wide=TRUE)
  
  # Transpose and flip to match rayshader orientation from terra
  elmat <- t(elmat)
  elmat <- elmat[, ncol(elmat):1]
  
  cat(sprintf("DEBUG: Matrix dimensions: %d x %d\n", nrow(elmat), ncol(elmat)))
  
  # Calculate resolution (meters per pixel) for correct zscale
  # In Mercator, resolution is constant per zoom
  # res = tile_size_meters / 512 (since we use @2x tiles)
  # tile_size_m calculated above
  # Need to recalculate based on current zoom
  max_extent <- 20037508.34
  tile_size_m <- (2 * max_extent) / (2 ^ zoom)
  resolution <- tile_size_m / 512
  
  # zscale should be equal to resolution (horizontal meters per unit)
  zscale_val <- resolution
  cat(sprintf("DEBUG: Calculated resolution/zscale: %.2f meters/pixel\n", zscale_val))
  
  # Render High Quality 2D Map
  # - Use correct zscale to fix "flatness"
  # - Add height_shade to provide color variation by elevation (fixes "green square")
  # - Use sphere_shade for lighting
  
  outfile <- tempfile(fileext = ".png")
  
  hillshade <- elmat %>%
    sphere_shade(texture = "imhof1", zscale = zscale_val) %>%
    add_overlay(height_shade(elmat), alphalayer = 0.5) %>%
    add_shadow(ray_shade(elmat, zscale = zscale_val, maxsearch = 300), 0.5) %>%
    add_shadow(ambient_shade(elmat, zscale = zscale_val), 0)

  # Save directly to file using save_png (part of rayshader)
  save_png(hillshade, outfile)
  
  # Convert to base64
  b64 <- base64enc::base64encode(outfile)
  
  # rgl cleanup not needed for 2D
  
  # Print MARKER then base64 to ensure we can parse it from stdout mixing
  # Restore output to console for the final result
  sink(type = "message")
  sink(type = "output")
  
  cat("___IMAGE_START___")
  cat(b64)
  cat("___IMAGE_END___")
  
}, error = function(e) {
  # If error, print to stderr (or stdout with error marker)
  sink(type = "message")
  sink(type = "output")
  cat(sprintf("ERROR: %s", e$message))
  quit(status = 1)
})
