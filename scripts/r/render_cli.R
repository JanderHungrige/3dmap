#!/usr/bin/env Rscript
#
# Thin shell around render_relief(): parse arguments, decode the heightmap, shade it,
# print a JSON report on stdout.
#
#   Rscript scripts/r/render_cli.R \
#     --heightmap h.png --meta h.json --out relief.png \
#     [--max-edge 2048] [--no-ambient] [--ray-maxsearch 300] \
#     [--ambient-sunbreaks 24] [--texture imhof1] [--cores 1]
#
# Success: exit 0, a JSON object on stdout.
# Failure: exit 1, a message on stderr. No markers, no base64 smuggled through stdout —
# the caller gets a file path and an exit status.

suppressPackageStartupMessages(library(jsonlite))

this_file <- sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value = TRUE)[1])
this_dir <- dirname(normalizePath(this_file))
source(file.path(this_dir, "heightmap.R"))
source(file.path(this_dir, "relief.R"))

args <- commandArgs(trailingOnly = TRUE)

flag_value <- function(name, default = NULL) {
  i <- match(paste0("--", name), args)
  if (is.na(i) || i == length(args)) return(default)
  args[i + 1]
}
flag_set <- function(name) paste0("--", name) %in% args
num_or <- function(x, default) if (is.null(x)) default else as.numeric(x)

heightmap <- flag_value("heightmap")
meta_path <- flag_value("meta")
out_path <- flag_value("out")

if (is.null(heightmap) || is.null(meta_path) || is.null(out_path)) {
  write("usage: render_cli.R --heightmap <png> --meta <json> --out <png> [options]", stderr())
  quit(status = 2)
}

result <- tryCatch(
  {
    decoded <- read_heightmap_png(heightmap, meta_path)

    params <- relief_params(
      max_edge = num_or(flag_value("max-edge"), 0),
      texture = flag_value("texture", "imhof1"),
      height_alpha = num_or(flag_value("height-alpha"), 0.5),
      ray_maxsearch = num_or(flag_value("ray-maxsearch"), 300),
      ambient = !flag_set("no-ambient"),
      ambient_sunbreaks = num_or(flag_value("ambient-sunbreaks"), 24),
      cores = num_or(flag_value("cores"), 1)
    )

    render_relief(decoded$mat, decoded$meta, params, out_path)
  },
  error = function(e) {
    write(paste0("render_cli: ", conditionMessage(e)), stderr())
    quit(status = 1)
  }
)

cat(toJSON(
  list(
    path = result$path,
    width = result$dims[1],
    height = result$dims[2],
    timings = result$timings
  ),
  auto_unbox = TRUE, digits = NA
))
cat("\n")
