/**
 * The wire format carrying the app's filtered heightmap to the rayshader renderer.
 *
 * The renderer used to fetch its own Mapbox tiles and re-derive the zoom, mosaic, extent
 * and crop independently of the app (`render_map.R:40-130`). Two computations that have
 * to agree is one more than necessary, and they disagreed in the ways you would expect —
 * shading built from raw elevations while the mesh was displaced from *filtered* ones.
 * Handing over the array the mesh already uses removes both problems at the source.
 *
 * Elevations travel in the red and green channels of an RGBA image, high byte first.
 * That is the same trick Mapbox Terrain-RGB uses — and which `lib/tileStitcher.ts`
 * already decodes — chosen here because a browser canvas is 8 bits per channel and
 * cannot write true 16-bit PNG without shipping an image library to the client.
 */

/** Round-trip fidelity the encoder guarantees. Terrain-RGB itself is decimetre. */
export const MAX_ROUND_TRIP_ERROR_M = 0.1;

/**
 * Widest elevation range representable at that fidelity.
 *
 * 65536 levels at a quantisation error of scale/2, so scale may reach 0.2 m.
 * No single bounding box comes close — Everest's own spans roughly 3800 m.
 */
export const MAX_REPRESENTABLE_RANGE_M = 65535 * (MAX_ROUND_TRIP_ERROR_M * 2);

/** Floor for the adaptive scale, so flat ground cannot divide by a zero range. */
const MIN_SCALE = 1e-6;

export interface HeightmapMeta {
  width: number;
  height: number;
  /** Metres of ground per grid cell — the renderer's `zscale`. */
  metersPerPixel: number;
  /** Elevation encoded by u16 = 0. */
  minElevation: number;
  /** Metres per u16 step. */
  scale: number;
  /** Bumped when the format or the shading changes; part of the cache key. */
  renderVersion: string;
}

export interface PackedHeightmap {
  /** RGBA bytes, row-major, row 0 = north. */
  rgba: Uint8ClampedArray;
  meta: HeightmapMeta;
}

export interface PackOptions {
  metersPerPixel: number;
  renderVersion: string;
}

/**
 * Pack metre elevations into RGBA bytes.
 *
 * The scale is derived from the data rather than fixed: a city bbox with 40 m of relief
 * gets sub-millimetre precision, and only kilometres of relief spend the whole budget.
 * A fixed decimetre scale would be simultaneously coarser than necessary for flat ground
 * and unable to represent more than 6553 m.
 */
export function packHeights(
  heights: Float32Array,
  width: number,
  height: number,
  options: PackOptions
): PackedHeightmap {
  if (heights.length !== width * height) {
    throw new Error(
      `heightmapCodec: heights length ${heights.length} does not match ${width}x${height} ` +
        `(expected ${width * height})`
    );
  }

  const { minElevation, maxElevation } = finiteBounds(heights);
  const range = maxElevation - minElevation;

  if (range > MAX_REPRESENTABLE_RANGE_M) {
    throw new Error(
      `heightmapCodec: elevation range ${range.toFixed(1)} m exceeds the ` +
        `${MAX_REPRESENTABLE_RANGE_M} m representable at ${MAX_ROUND_TRIP_ERROR_M} m precision`
    );
  }

  const scale = Math.max(range / 65535, MIN_SCALE);
  const rgba = new Uint8ClampedArray(width * height * 4);

  for (let i = 0; i < heights.length; i++) {
    // A hole in the tile data reads as low ground, never as a wrapped-around spike.
    const metres = Number.isFinite(heights[i]) ? heights[i] : minElevation;
    const u16 = clampU16(Math.round((metres - minElevation) / scale));
    const o = i * 4;
    rgba[o] = u16 >> 8;
    rgba[o + 1] = u16 & 0xff;
    rgba[o + 2] = 0; // reserved — a spare byte for a future third digit
    rgba[o + 3] = 255; // opaque, or the canvas premultiplies and corrupts the payload
  }

  return {
    rgba,
    meta: {
      width,
      height,
      metersPerPixel: options.metersPerPixel,
      minElevation,
      scale,
      renderVersion: options.renderVersion,
    },
  };
}

/**
 * Recover metre elevations.
 *
 * Production decoding happens in R; this exists so the round trip can be asserted
 * without invoking R, and for any later TypeScript consumer.
 */
export function unpackHeights(rgba: Uint8ClampedArray, meta: HeightmapMeta): Float32Array {
  const count = meta.width * meta.height;
  if (rgba.length !== count * 4) {
    throw new Error(
      `heightmapCodec: rgba length ${rgba.length} does not match ${meta.width}x${meta.height}`
    );
  }

  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const o = i * 4;
    const u16 = (rgba[o] << 8) | rgba[o + 1];
    out[i] = u16 * meta.scale + meta.minElevation;
  }
  return out;
}

/** Bounds over finite samples only, so one NaN cannot poison the whole mapping. */
function finiteBounds(heights: Float32Array): {
  minElevation: number;
  maxElevation: number;
} {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < heights.length; i++) {
    const h = heights[i];
    if (!Number.isFinite(h)) continue;
    if (h < min) min = h;
    if (h > max) max = h;
  }
  // An all-NaN grid still has to produce a usable mapping rather than Infinity.
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { minElevation: 0, maxElevation: 0 };
  return { minElevation: min, maxElevation: max };
}

function clampU16(v: number): number {
  if (v < 0) return 0;
  if (v > 65535) return 65535;
  return v;
}
