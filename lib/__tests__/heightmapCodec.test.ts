/**
 * The wire format between the app and the rayshader renderer.
 *
 * Everything downstream inherits this contract, so the tests are about the properties
 * that later waves will depend on rather than about specific byte values: round-trip
 * fidelity, orientation, and the refusal to degrade silently.
 */
import { describe, it, expect } from 'vitest';
import {
  packHeights,
  unpackHeights,
  MAX_REPRESENTABLE_RANGE_M,
  MAX_ROUND_TRIP_ERROR_M,
} from '../heightmapCodec';

const OPTS = { metersPerPixel: 9.55, renderVersion: 'test-1' };

/** Terrain with real relief — smooth ground plus sharper ridges. */
function terrain(width: number, height: number, relief = 900): Float32Array {
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const v = y / height;
      out[y * width + x] =
        120 + relief * (0.5 * Math.sin(u * 6) * Math.cos(v * 4) + 0.2 * Math.sin(u * 31));
    }
  }
  return out;
}

function maxError(a: Float32Array, b: Float32Array): number {
  let worst = 0;
  for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
  return worst;
}

describe('packHeights / unpackHeights', () => {
  it('round-trips real terrain within a decimetre', () => {
    const heights = terrain(64, 48);
    const packed = packHeights(heights, 64, 48, OPTS);

    const back = unpackHeights(packed.rgba, packed.meta);

    expect(back).toHaveLength(heights.length);
    expect(maxError(heights, back)).toBeLessThanOrEqual(MAX_ROUND_TRIP_ERROR_M);
  });

  it('is far more precise than a decimetre on flat ground', () => {
    // A city bbox with 40 m of relief should not be quantised as if it were a mountain
    // range — the adaptive scale is the whole reason this is not fixed at 0.1 m.
    const heights = terrain(32, 32, 40);
    const packed = packHeights(heights, 32, 32, OPTS);

    const back = unpackHeights(packed.rgba, packed.meta);

    expect(maxError(heights, back)).toBeLessThan(0.001);
  });

  it('emits RGBA with blue reserved and alpha fully opaque', () => {
    // Alpha below 255 makes the canvas premultiply and corrupts the packed bytes.
    const packed = packHeights(terrain(16, 16), 16, 16, OPTS);

    expect(packed.rgba).toHaveLength(16 * 16 * 4);
    for (let i = 0; i < packed.rgba.length; i += 4) {
      expect(packed.rgba[i + 2]).toBe(0);
      expect(packed.rgba[i + 3]).toBe(255);
    }
  });

  it('packs high byte in red and low byte in green', () => {
    const heights = new Float32Array([0, 1000]);
    const packed = packHeights(heights, 2, 1, OPTS);
    const { scale, minElevation } = packed.meta;

    const u16 = Math.round((1000 - minElevation) / scale);
    expect(packed.rgba[4]).toBe(u16 >> 8);
    expect(packed.rgba[5]).toBe(u16 & 0xff);
  });

  it('records the metadata the renderer cannot infer from pixels', () => {
    const packed = packHeights(terrain(8, 8), 8, 8, OPTS);

    expect(packed.meta.width).toBe(8);
    expect(packed.meta.height).toBe(8);
    // zscale depends on this — without it the relief's exaggeration is arbitrary.
    expect(packed.meta.metersPerPixel).toBe(9.55);
    expect(packed.meta.renderVersion).toBe('test-1');
    expect(packed.meta.scale).toBeGreaterThan(0);
  });

  it('preserves row-major order with row 0 as north', () => {
    // Row 0 must survive as row 0. Every downstream orientation bug traces here.
    const heights = new Float32Array([0, 0, 500, 500]); // row 0 low, row 1 high
    const packed = packHeights(heights, 2, 2, OPTS);

    const back = unpackHeights(packed.rgba, packed.meta);

    expect(back[0]).toBeCloseTo(0, 3);
    expect(back[1]).toBeCloseTo(0, 3);
    expect(back[2]).toBeCloseTo(500, 3);
    expect(back[3]).toBeCloseTo(500, 3);
  });

  it('clamps non-finite samples to the floor instead of wrapping to garbage', () => {
    const heights = new Float32Array([100, NaN, 300, Infinity]);
    const packed = packHeights(heights, 4, 1, OPTS);

    const back = unpackHeights(packed.rgba, packed.meta);

    expect(Number.isFinite(back[1])).toBe(true);
    expect(Number.isFinite(back[3])).toBe(true);
    expect(back[1]).toBeCloseTo(packed.meta.minElevation, 3);
    expect(back[3]).toBeCloseTo(packed.meta.minElevation, 3);
  });

  it('handles perfectly flat terrain without dividing by a zero range', () => {
    const heights = new Float32Array(16).fill(42);
    const packed = packHeights(heights, 4, 4, OPTS);

    const back = unpackHeights(packed.rgba, packed.meta);

    expect(Number.isFinite(packed.meta.scale)).toBe(true);
    expect(packed.meta.scale).toBeGreaterThan(0);
    expect(maxError(heights, back)).toBeLessThanOrEqual(MAX_ROUND_TRIP_ERROR_M);
  });

  it('refuses a range it cannot represent at the promised precision', () => {
    const heights = new Float32Array([0, MAX_REPRESENTABLE_RANGE_M + 1000]);

    expect(() => packHeights(heights, 2, 1, OPTS)).toThrow(/range/i);
  });

  it('accepts a range right at the representable limit', () => {
    const heights = new Float32Array([0, MAX_REPRESENTABLE_RANGE_M]);
    const packed = packHeights(heights, 2, 1, OPTS);

    const back = unpackHeights(packed.rgba, packed.meta);

    expect(maxError(heights, back)).toBeLessThanOrEqual(MAX_ROUND_TRIP_ERROR_M);
  });

  it('rejects a heights array that does not match the stated dimensions', () => {
    expect(() => packHeights(new Float32Array(10), 4, 4, OPTS)).toThrow(/10|16|length/i);
  });

  it('survives a grid the size of a real tile stitch', () => {
    // The measured local run was 1511 x 1623; this is the same order of magnitude.
    const w = 1024;
    const h = 768;
    const heights = terrain(w, h);

    const packed = packHeights(heights, w, h, OPTS);
    const back = unpackHeights(packed.rgba, packed.meta);

    expect(packed.rgba).toHaveLength(w * h * 4);
    expect(maxError(heights, back)).toBeLessThanOrEqual(MAX_ROUND_TRIP_ERROR_M);
  });
});
