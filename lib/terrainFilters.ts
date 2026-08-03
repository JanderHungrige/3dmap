/**
 * Artifact filtering utilities for terrain height data
 */

export type FilterMethod = 'none' | 'capping' | 'median';

/**
 * Called during filtering with the number of image rows completed. Used by the
 * terrain filter worker to report real progress instead of an indefinite spinner.
 */
export type FilterProgress = (rowsDone: number, rowsTotal: number) => void;

/** Rows between progress callbacks — small enough to feel live, rare enough to be free. */
const PROGRESS_ROW_BATCH = 64;

export const MAX_SPIKE_HEIGHT = 3500; // meters - reasonable maximum elevation
export const ABSOLUTE_MAX_HEIGHT = 8000; // Hard cap for extreme outliers (pre-filter safety)
export const HAMPEL_THRESHOLD_MULTIPLIER = 3.0; // k value for Hampel filter (standard robust threshold)

/**
 * Convert Terrain-RGB pixel to height in meters
 * Applies absolute maximum height cap as pre-filter safety measure
 */
function terrainRGBToHeight(r: number, g: number, b: number): number {
  const height = -10000 + ((r * 256 * 256 + g * 256 + b) * 0.1);
  // Hard cap at ABSOLUTE_MAX_HEIGHT to prevent extreme outliers
  return Math.min(height, ABSOLUTE_MAX_HEIGHT);
}

/**
 * Apply capping filter: clamp heights above MAX_SPIKE_HEIGHT
 */
export function applyCappingFilter(
  imageData: ImageData,
  width: number,
  height: number
): Float32Array {
  const filtered = new Float32Array(width * height);
  const data = imageData.data;

  for (let i = 0; i < width * height; i++) {
    const idx = i * 4;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const elevation = terrainRGBToHeight(r, g, b);
    
    // Cap at maximum spike height
    filtered[i] = Math.min(elevation, MAX_SPIKE_HEIGHT);
  }

  return filtered;
}

/**
 * Insertion sort the first `n` entries of `buf` ascending, in place.
 *
 * At n <= 25 this beats Array.prototype.sort by a wide margin: no comparator
 * call per comparison, no allocation, and the data stays in a typed array.
 */
function insertionSort(buf: Float64Array, n: number): void {
  for (let i = 1; i < n; i++) {
    const v = buf[i];
    let j = i - 1;
    while (j >= 0 && buf[j] > v) {
      buf[j + 1] = buf[j];
      j--;
    }
    buf[j + 1] = v;
  }
}

/**
 * Median of the first `n` entries of an already-sorted buffer.
 * Even-length sets average the two middle values — same convention as before.
 */
function medianOfSorted(sorted: Float64Array, n: number): number {
  const mid = n >> 1;
  return n % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Median Absolute Deviation of an already-sorted kernel, without a second sort.
 *
 * Once `sorted` is ascending, the absolute deviations |x_i - m| form two runs
 * that are each already ordered: walking left from the median gives increasing
 * deviations, and so does walking right. The MAD is therefore a k-th smallest
 * element of a merge of two sorted runs, which a two-pointer walk finds in
 * linear time. Result is exactly what sorting the deviations would produce.
 */
function medianAbsoluteDeviation(sorted: Float64Array, n: number, median: number): number {
  const mid = n >> 1;
  let i = mid - 1; // walks down the left run
  let j = mid; // walks up the right run
  let prev = 0;
  let cur = 0;

  // After this loop `cur` is deviation #mid and `prev` is deviation #(mid-1).
  for (let c = 0; c <= mid; c++) {
    prev = cur;
    if (i >= 0 && j < n) {
      const left = median - sorted[i];
      const right = sorted[j] - median;
      if (left <= right) {
        cur = left;
        i--;
      } else {
        cur = right;
        j++;
      }
    } else if (i >= 0) {
      cur = median - sorted[i];
      i--;
    } else {
      cur = sorted[j] - median;
      j++;
    }
  }

  return n % 2 === 0 ? (prev + cur) / 2 : cur;
}

/**
 * Gather the 5x5 neighbourhood around (x, y) into `out`, skipping out-of-bounds
 * samples. Returns the number of samples written (9 at a corner, 25 in the
 * interior).
 */
function gather5x5(
  heights: Float32Array,
  width: number,
  height: number,
  x: number,
  y: number,
  out: Float64Array
): number {
  const yStart = y - 2 < 0 ? 0 : y - 2;
  const yEnd = y + 2 >= height ? height - 1 : y + 2;
  const xStart = x - 2 < 0 ? 0 : x - 2;
  const xEnd = x + 2 >= width ? width - 1 : x + 2;

  let n = 0;
  for (let ny = yStart; ny <= yEnd; ny++) {
    const row = ny * width;
    for (let nx = xStart; nx <= xEnd; nx++) {
      out[n++] = heights[row + nx];
    }
  }
  return n;
}

/**
 * Apply Hampel filter with 5x5 kernel: statistically robust outlier detection
 * Uses Median Absolute Deviation (MAD) for adaptive spike detection.
 *
 * Output is byte-identical to the original implementation (see
 * lib/__tests__/terrainFilters.parity.test.ts) — this version only removes
 * per-pixel allocation and comparator overhead:
 *   - two 25-element scratch buffers reused across the whole image
 *   - insertion sort instead of Array.prototype.sort
 */
export function applyHampelFilter(
  imageData: ImageData,
  width: number,
  height: number,
  onProgress?: FilterProgress
): Float32Array {
  // First, decode all heights (with absolute max cap applied)
  const heights = new Float32Array(width * height);
  const data = imageData.data;

  for (let i = 0; i < width * height; i++) {
    const idx = i * 4;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    heights[i] = terrainRGBToHeight(r, g, b);
  }

  // Then apply 5x5 Hampel filter
  const filtered = new Float32Array(heights);

  // Scratch buffer — allocated once for the whole image, not once per pixel.
  const kernel = new Float64Array(25);
  const epsilon = 0.01;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const centerHeight = heights[idx];

      // Get 5x5 kernel heights (25 points including center)
      const n = gather5x5(heights, width, height, x, y, kernel);

      // Only process if we have enough samples (at least 9 points for meaningful
      // statistics). For pixels within 2 pixels of edge, we may have fewer samples.
      if (n >= 9) {
        // Step 1: Calculate local median M. The median of a multiset does not
        // depend on element order, so sorting the scratch buffer in place is safe.
        insertionSort(kernel, n);
        const localMedian = medianOfSorted(kernel, n);

        // Step 2: Calculate Median Absolute Deviation (MAD)
        const mad = medianAbsoluteDeviation(kernel, n, localMedian);

        // Step 3: Threshold check - spike if |H_center - M| > k * MAD
        // Use a small epsilon to handle near-zero MAD cases
        const threshold = HAMPEL_THRESHOLD_MULTIPLIER * (mad + epsilon);
        const deviation = Math.abs(centerHeight - localMedian);

        if (deviation > threshold) {
          // Step 4: Replace spike with local median M
          filtered[idx] = localMedian;
        }
      }
      // For boundary pixels with insufficient samples (<9), keep original value
      // (they're already capped by ABSOLUTE_MAX_HEIGHT during decoding)
    }

    if (onProgress && (y + 1) % PROGRESS_ROW_BATCH === 0) onProgress(y + 1, height);
  }

  onProgress?.(height, height);
  return filtered;
}

/**
 * Apply no filtering (raw data)
 */
export function applyNoFilter(
  imageData: ImageData,
  width: number,
  height: number
): Float32Array {
  const heights = new Float32Array(width * height);
  const data = imageData.data;

  for (let i = 0; i < width * height; i++) {
    const idx = i * 4;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    heights[i] = terrainRGBToHeight(r, g, b);
  }

  return heights;
}

/**
 * Apply the selected filter method to terrain ImageData
 */
export function applyTerrainFilter(
  imageData: ImageData,
  width: number,
  height: number,
  filterMethod: FilterMethod,
  onProgress?: FilterProgress
): Float32Array {
  switch (filterMethod) {
    case 'capping': {
      // Single linear pass — reporting mid-way progress would be noise.
      const result = applyCappingFilter(imageData, width, height);
      onProgress?.(height, height);
      return result;
    }
    case 'median':
      // 'median' now maps to Hampel filter for backward compatibility
      return applyHampelFilter(imageData, width, height, onProgress);
    case 'none':
    default: {
      const result = applyNoFilter(imageData, width, height);
      onProgress?.(height, height);
      return result;
    }
  }
}

