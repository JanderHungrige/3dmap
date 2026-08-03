import { describe, it, expect } from 'vitest';
import { applyTerrainFilter, FilterMethod } from '@/lib/terrainFilters';
import { TERRAINS } from './terrainFixtures';

/**
 * The worker reports progress by row batches. These tests pin the contract the
 * worker relies on: monotonic row counts, a guaranteed final 100% report, and
 * output that is unaffected by whether a progress callback was supplied.
 */

const METHODS: FilterMethod[] = ['none', 'capping', 'median'];

describe('applyTerrainFilter progress reporting', () => {
  for (const method of METHODS) {
    it(`always reports completion exactly at the last row for "${method}"`, () => {
      const height = 200;
      const img = TERRAINS[3].make(64, height);
      const reports: number[] = [];

      applyTerrainFilter(img, 64, height, method, (rowsDone, rowsTotal) => {
        expect(rowsTotal).toBe(height);
        reports.push(rowsDone);
      });

      expect(reports.length).toBeGreaterThan(0);
      expect(reports[reports.length - 1]).toBe(height);
      // Monotonically non-decreasing, never past the end.
      for (let i = 1; i < reports.length; i++) {
        expect(reports[i]).toBeGreaterThanOrEqual(reports[i - 1]);
      }
      expect(Math.max(...reports)).toBeLessThanOrEqual(height);
    });

    it(`produces identical output with and without a progress callback for "${method}"`, () => {
      const img = TERRAINS[0].make(48, 37);
      const withoutCb = applyTerrainFilter(img, 48, 37, method);
      const withCb = applyTerrainFilter(img, 48, 37, method, () => {});

      expect(withCb.length).toBe(withoutCb.length);
      for (let i = 0; i < withoutCb.length; i++) {
        if (!Object.is(withCb[i], withoutCb[i])) {
          throw new Error(`${method}: progress callback changed output at index ${i}`);
        }
      }
    });
  }

  it('reports intermediate progress for the expensive Hampel path', () => {
    const height = 300;
    const img = TERRAINS[3].make(32, height);
    const reports: number[] = [];
    applyTerrainFilter(img, 32, height, 'median', (rowsDone) => reports.push(rowsDone));

    // Not just a single 100% report at the end — the progress bar needs steps.
    expect(reports.filter((r) => r < height).length).toBeGreaterThan(1);
  });
});
