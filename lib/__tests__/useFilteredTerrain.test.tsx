// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { useFilteredTerrain } from '@/lib/useFilteredTerrain';
import type { FilterMethod } from '@/lib/terrainFilters';
import { makeImageData } from './terrainFixtures';

/**
 * The central claim of this wave is that work is not redone when its inputs did
 * not change — specifically that dragging the height-exaggeration slider never
 * re-filters the terrain. That is a claim about effect dependencies, so it is
 * asserted here rather than left to a browser observation.
 *
 * jsdom has no Worker, so useFilteredTerrain takes its synchronous fallback path.
 * That is exactly what we want: every filter run becomes a countable call.
 */

const filterSpy = vi.hoisted(() => vi.fn());

vi.mock('@/lib/terrainFilters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/terrainFilters')>();
  return {
    ...actual,
    applyTerrainFilter: (...args: Parameters<typeof actual.applyTerrainFilter>) => {
      filterSpy(args[3]);
      return actual.applyTerrainFilter(...args);
    },
  };
});

const noop = () => {};

/**
 * Stands in for TerrainMesh: it takes a display-only prop (heightExaggeration)
 * alongside the filter inputs, mirroring how the real components are wired.
 */
function Harness({
  imageData,
  filterMethod,
  heightExaggeration,
}: {
  imageData: ImageData | null;
  filterMethod: FilterMethod;
  heightExaggeration: number;
}) {
  const { filteredTerrain } = useFilteredTerrain(imageData, filterMethod, noop, noop);
  return (
    <div data-testid="out">
      {filteredTerrain ? `${filteredTerrain.width}x${filteredTerrain.height}` : 'none'}:
      {heightExaggeration}
    </div>
  );
}

describe('useFilteredTerrain memoization', () => {
  beforeEach(() => filterSpy.mockClear());
  afterEach(() => cleanup());

  it('does not re-filter when only heightExaggeration changes', () => {
    const img = makeImageData(32, 32, (x, y) => x * 3 + y);
    const { rerender, getByTestId } = render(
      <Harness imageData={img} filterMethod="median" heightExaggeration={1} />
    );

    expect(filterSpy).toHaveBeenCalledTimes(1);

    for (const h of [1.2, 1.4, 1.6, 1.8, 2.0, 2.5, 3.0, 4.0, 5.0]) {
      rerender(<Harness imageData={img} filterMethod="median" heightExaggeration={h} />);
    }

    // Nine further renders with a changed display prop: still one filter run.
    expect(filterSpy).toHaveBeenCalledTimes(1);
    expect(getByTestId('out').textContent).toContain('32x32');
  });

  it('does not re-filter on a re-render with identical props', () => {
    const img = makeImageData(16, 16, () => 400);
    const { rerender } = render(
      <Harness imageData={img} filterMethod="capping" heightExaggeration={1} />
    );
    rerender(<Harness imageData={img} filterMethod="capping" heightExaggeration={1} />);
    rerender(<Harness imageData={img} filterMethod="capping" heightExaggeration={1} />);

    expect(filterSpy).toHaveBeenCalledTimes(1);
  });

  it('does re-filter when the filter method changes', () => {
    const img = makeImageData(16, 16, (x) => x * 10);
    const { rerender } = render(
      <Harness imageData={img} filterMethod="none" heightExaggeration={1} />
    );
    expect(filterSpy).toHaveBeenCalledTimes(1);

    rerender(<Harness imageData={img} filterMethod="median" heightExaggeration={1} />);
    expect(filterSpy).toHaveBeenCalledTimes(2);
    expect(filterSpy).toHaveBeenLastCalledWith('median');
  });

  it('does re-filter when new terrain data arrives', () => {
    const first = makeImageData(16, 16, () => 100);
    const second = makeImageData(16, 16, () => 900);
    const { rerender } = render(
      <Harness imageData={first} filterMethod="median" heightExaggeration={1} />
    );
    expect(filterSpy).toHaveBeenCalledTimes(1);

    rerender(<Harness imageData={second} filterMethod="median" heightExaggeration={1} />);
    expect(filterSpy).toHaveBeenCalledTimes(2);
  });

  it('exposes elevation bounds derived from the same filtered data', () => {
    const img = makeImageData(8, 8, (x, y) => 100 + x * 10 + y);
    let captured: { min: number; max: number } | null = null;

    function Probe() {
      const { filteredTerrain } = useFilteredTerrain(img, 'none', noop, noop);
      if (filteredTerrain) {
        captured = {
          min: filteredTerrain.minElevation,
          max: filteredTerrain.maxElevation,
        };
      }
      return null;
    }

    render(<Probe />);
    expect(captured).not.toBeNull();
    expect(captured!.min).toBeLessThan(captured!.max);
    expect(captured!.min).toBeCloseTo(100, 1);
  });
});
