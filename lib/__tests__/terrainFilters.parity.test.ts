import { describe, it, expect } from 'vitest';
import {
  applyHampelFilter,
  applyTerrainFilter,
  applyCappingFilter,
  applyNoFilter,
  ABSOLUTE_MAX_HEIGHT,
  MAX_SPIKE_HEIGHT,
} from '@/lib/terrainFilters';
import { applyHampelFilterReference } from './hampelReference';
import { TERRAINS, makeImageData } from './terrainFixtures';

/**
 * The fast-hampel-filter rewrite is only legitimate if its output is exactly
 * the output of the implementation it replaced. These tests assert bit-level
 * equality, not approximate equality — "faster" is not a claim we can make
 * without proving the result is unchanged.
 */

// Includes non-square and odd sizes so row/column boundary handling is covered,
// plus 2x2 (fewer than 9 kernel samples -> pixel must be left untouched).
const SIZES: Array<[number, number]> = [
  [2, 2],
  [3, 3],
  [5, 5],
  [17, 9],
  [9, 17],
  [64, 64],
];

function expectBitIdentical(actual: Float32Array, expected: Float32Array, label: string) {
  expect(actual.length, `${label}: length`).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) {
    if (!Object.is(actual[i], expected[i])) {
      throw new Error(
        `${label}: mismatch at index ${i} — got ${actual[i]}, expected ${expected[i]}`
      );
    }
  }
}

describe('applyHampelFilter parity with pre-optimization reference', () => {
  for (const terrain of TERRAINS) {
    for (const [w, h] of SIZES) {
      it(`is byte-identical for ${terrain.name} at ${w}x${h}`, () => {
        const img = terrain.make(w, h);
        const expected = applyHampelFilterReference(img, w, h);
        const actual = applyHampelFilter(img, w, h);
        expectBitIdentical(actual, expected, `${terrain.name} ${w}x${h}`);
      });
    }
  }

  it('does not mutate the input ImageData', () => {
    const img = TERRAINS[0].make(32, 32);
    const before = Uint8ClampedArray.from(img.data);
    applyHampelFilter(img, 32, 32);
    expect(Array.from(img.data)).toEqual(Array.from(before));
  });

  it('is deterministic across repeated calls (scratch buffers fully reset)', () => {
    const img = TERRAINS[3].make(48, 31);
    const first = applyHampelFilter(img, 48, 31);
    const second = applyHampelFilter(img, 48, 31);
    expectBitIdentical(second, first, 'repeat call');
  });
});

describe('Hampel filter semantics', () => {
  it('leaves a 2x2 image untouched (fewer than 9 kernel samples)', () => {
    const img = makeImageData(2, 2, (x, y) => (x === 0 && y === 0 ? 7000 : 100));
    const filtered = applyHampelFilter(img, 2, 2);
    const raw = applyNoFilter(img, 2, 2);
    expectBitIdentical(filtered, raw, '2x2 untouched');
  });

  it('replaces an isolated spike with the local median', () => {
    const img = makeImageData(9, 9, (x, y) => (x === 4 && y === 4 ? 7500 : 200));
    const filtered = applyHampelFilter(img, 9, 9);
    expect(filtered[4 * 9 + 4]).toBeCloseTo(200, 3);
  });

  it('leaves flat terrain unchanged', () => {
    const img = makeImageData(16, 16, () => 640);
    const filtered = applyHampelFilter(img, 16, 16);
    for (let i = 0; i < filtered.length; i++) expect(filtered[i]).toBeCloseTo(640, 3);
  });

  it('caps decoded heights at ABSOLUTE_MAX_HEIGHT before filtering', () => {
    const img = makeImageData(4, 4, () => 12000);
    const raw = applyNoFilter(img, 4, 4);
    for (let i = 0; i < raw.length; i++) expect(raw[i]).toBe(ABSOLUTE_MAX_HEIGHT);
  });
});

describe('applyTerrainFilter dispatch', () => {
  const img = TERRAINS[3].make(24, 24);

  it("routes 'median' to the Hampel filter", () => {
    expectBitIdentical(
      applyTerrainFilter(img, 24, 24, 'median'),
      applyHampelFilter(img, 24, 24),
      'median dispatch'
    );
  });

  it("routes 'capping' to the capping filter and clamps at MAX_SPIKE_HEIGHT", () => {
    const capped = applyTerrainFilter(img, 24, 24, 'capping');
    expectBitIdentical(capped, applyCappingFilter(img, 24, 24), 'capping dispatch');
    for (let i = 0; i < capped.length; i++) expect(capped[i]).toBeLessThanOrEqual(MAX_SPIKE_HEIGHT);
  });

  it("routes 'none' to the raw decoder", () => {
    expectBitIdentical(
      applyTerrainFilter(img, 24, 24, 'none'),
      applyNoFilter(img, 24, 24),
      'none dispatch'
    );
  });
});
