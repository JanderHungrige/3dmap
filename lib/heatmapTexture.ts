/**
 * Elevation heatmap colouring.
 *
 * Previously duplicated verbatim in MapCanvas.tsx and CityscapeMap.tsx; the two
 * copies had already started to drift in their comments. Single source now.
 */

/**
 * Colour ramp for a normalized elevation: blue (low) → cyan → yellow → red (high).
 * Exported so the on-screen legend uses exactly the same ramp as the texture.
 */
export function heatmapColor(normalized: number): [number, number, number] {
  const clamped = Math.max(0, Math.min(1, normalized));

  if (clamped < 0.5) {
    // Blue to Cyan (0 -> 0.5)
    const t = clamped * 2;
    return [0, Math.round(255 * t), 255];
  }
  // Cyan to Yellow to Red (0.5 -> 1.0)
  const t = (clamped - 0.5) * 2;
  return [Math.round(255 * t), Math.round(255 * (1 - t)), 0];
}

/** CSS `rgb(...)` form of {@link heatmapColor}, for the legend swatches. */
export function heatmapColorCss(normalized: number): string {
  const [r, g, b] = heatmapColor(normalized);
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * Generate a heatmap texture from elevation data (red = high, blue = low).
 *
 * Note this decodes Terrain-RGB directly rather than reusing the filtered
 * heights — matching the original behaviour, where the heatmap shows the raw
 * elevation surface and only its min/max legend bounds come from filtered data.
 */
export function generateHeatmapTexture(
  terrainImageData: ImageData,
  width: number,
  height: number,
  minElevation: number,
  maxElevation: number
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const imageData = ctx.createImageData(width, height);

  const elevationRange = maxElevation - minElevation;
  const data = terrainImageData.data;
  const out = imageData.data;

  for (let i = 0; i < width * height; i++) {
    const idx = i * 4;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];

    // Convert RGB to elevation
    const elevation = -10000 + (r * 256 * 256 + g * 256 + b) * 0.1;

    // Normalize to 0-1 range
    const normalized = elevationRange > 0 ? (elevation - minElevation) / elevationRange : 0.5;

    const [red, green, blue] = heatmapColor(normalized);
    out[idx] = red;
    out[idx + 1] = green;
    out[idx + 2] = blue;
    out[idx + 3] = 255; // Alpha
  }

  ctx.putImageData(imageData, 0, 0);
  return canvas;
}
