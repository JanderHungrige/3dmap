/**
 * Frozen reference implementation of the pre-optimization Hampel filter.
 *
 * This is a verbatim copy of `applyHampelFilter` as it existed in
 * `lib/terrainFilters.ts` before the fast-hampel-filter rewrite. It exists
 * solely so the parity test can prove the optimized implementation produces
 * byte-identical output. Do not "clean up" or optimize this file — its whole
 * value is being an untouched baseline.
 */

const ABSOLUTE_MAX_HEIGHT = 8000;
const HAMPEL_THRESHOLD_MULTIPLIER = 3.0;

function terrainRGBToHeight(r: number, g: number, b: number): number {
  const height = -10000 + (r * 256 * 256 + g * 256 + b) * 0.1;
  return Math.min(height, ABSOLUTE_MAX_HEIGHT);
}

function calculateMedian(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function get5x5KernelHeights(
  heights: Float32Array,
  width: number,
  height: number,
  x: number,
  y: number
): number[] {
  const kernelHeights: number[] = [];

  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const nx = x + dx;
      const ny = y + dy;

      if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
        const idx = ny * width + nx;
        kernelHeights.push(heights[idx]);
      }
    }
  }

  return kernelHeights;
}

function calculateMAD(values: number[], median: number): number {
  const absoluteDeviations = values.map((v) => Math.abs(v - median));
  return calculateMedian(absoluteDeviations);
}

export function applyHampelFilterReference(
  imageData: ImageData,
  width: number,
  height: number
): Float32Array {
  const heights = new Float32Array(width * height);
  const data = imageData.data;

  for (let i = 0; i < width * height; i++) {
    const idx = i * 4;
    heights[i] = terrainRGBToHeight(data[idx], data[idx + 1], data[idx + 2]);
  }

  const filtered = new Float32Array(heights);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const centerHeight = heights[idx];

      const kernelHeights = get5x5KernelHeights(heights, width, height, x, y);

      if (kernelHeights.length >= 9) {
        const localMedian = calculateMedian(kernelHeights);
        const mad = calculateMAD(kernelHeights, localMedian);

        const epsilon = 0.01;
        const threshold = HAMPEL_THRESHOLD_MULTIPLIER * (mad + epsilon);
        const deviation = Math.abs(centerHeight - localMedian);

        if (deviation > threshold) {
          filtered[idx] = localMedian;
        }
      }
    }
  }

  return filtered;
}
