# What the child process runs (doc 28).
#
# Kept in its own file because callr starts a *fresh* R session with none of the parent's
# state: this has to be self-contained, and it has to be sourceable by a process that
# knows nothing except the directory it was told about.
#
# Nothing here decides anything. The parent has already validated the request, chosen the
# cache key and picked the output path; this renders and reports.

#' Render one job, writing stage markers as it goes.
#'
#' @param r_dir directory holding the R modules
#' @param heightmap_path,meta_path the doc 20 wire format, already validated
#' @param out_path where the PNG goes — scratch, not the cache. The parent commits the
#'   result only after seeing a clean exit, so a child that dies mid-write cannot publish
#'   a partial image.
#' @param progress_path a small JSON file the parent polls
render_job_worker <- function(r_dir, heightmap_path, meta_path, out_path, params,
                              progress_path) {
  source(file.path(r_dir, "heightmap.R"))
  source(file.path(r_dir, "relief.R"))

  decoded <- read_heightmap_png(heightmap_path, meta_path)

  # Written atomically: the parent may read this at any instant, and a torn read would
  # otherwise show a stage that does not exist. The parent tolerates a bad parse anyway —
  # both, because a wrong progress report is cheap to prevent and annoying to debug.
  report <- function(stage, done) {
    temp <- paste0(progress_path, ".tmp")
    writeLines(
      jsonlite::toJSON(list(stage = stage, done = as.list(done)), auto_unbox = TRUE),
      temp
    )
    file.rename(temp, progress_path)
  }

  result <- render_relief(decoded$mat, decoded$meta, params, out_path, on_stage = report)

  report("finished", result$timings)
  invisible(result)
}
