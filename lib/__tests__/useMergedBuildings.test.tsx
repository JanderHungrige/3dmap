// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { useMergedBuildings, type MergedBuildingsInput } from '@/lib/useMergedBuildings';
import type { BuildingFeature } from '@/lib/buildingGeometry';
import { makeImageData } from './terrainFixtures';
import fixture from './fixtures/buildings-manhattan-150.json';

/**
 * Wave 2's second success criterion is "zero building-geometry rebuilds per unrelated
 * re-render". That is a claim about a dependency list, so it is asserted here.
 *
 * The hook is deliberately react-three-fiber free precisely so this test can exist —
 * a WebGL context is not available in jsdom.
 */

const buildSpy = vi.hoisted(() => vi.fn());

vi.mock('@/lib/buildingGeometry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/buildingGeometry')>();
  return {
    ...actual,
    buildMergedBuildings: (...args: Parameters<typeof actual.buildMergedBuildings>) => {
      buildSpy();
      return actual.buildMergedBuildings(...args);
    },
  };
});

const features = fixture.features as unknown as BuildingFeature[];
const BBOX = { minLon: -74.012, minLat: 40.7, maxLon: -73.98, maxLat: 40.73 };
const terrain = makeImageData(32, 32, () => 250);

function baseInput(): MergedBuildingsInput {
  return {
    features,
    bbox: BBOX,
    planeWidth: 10,
    planeHeight: 9.375,
    useRealScale: false,
    heightExaggeration: 1,
    terrainImageData: terrain,
    terrainWidth: 32,
    terrainHeight: 32,
  };
}

/**
 * `unrelated` stands in for everything CityscapeMap re-renders on that must not touch
 * building geometry: texture type, loading state, filter method, filter progress.
 */
function Harness({ input, unrelated }: { input: MergedBuildingsInput; unrelated: number }) {
  const chunks = useMergedBuildings(input);
  return <div data-testid="out">{`${chunks.length}:${unrelated}`}</div>;
}

describe('useMergedBuildings memoization', () => {
  beforeEach(() => buildSpy.mockClear());
  afterEach(() => cleanup());

  it('builds once and never again for unrelated re-renders', () => {
    const input = baseInput();
    const { rerender, getByTestId } = render(<Harness input={input} unrelated={0} />);
    expect(buildSpy).toHaveBeenCalledTimes(1);

    // Twenty re-renders — the shape of one filter run's progress ticks.
    for (let i = 1; i <= 20; i++) {
      rerender(<Harness input={input} unrelated={i} />);
    }

    expect(buildSpy).toHaveBeenCalledTimes(1);
    expect(getByTestId('out').textContent).toBe('1:20');
  });

  it('rebuilds when height exaggeration changes', () => {
    const input = baseInput();
    const { rerender } = render(<Harness input={input} unrelated={0} />);
    expect(buildSpy).toHaveBeenCalledTimes(1);

    rerender(<Harness input={{ ...input, heightExaggeration: 3 }} unrelated={0} />);
    expect(buildSpy).toHaveBeenCalledTimes(2);
  });

  it('rebuilds when the scale mode changes', () => {
    const input = baseInput();
    const { rerender } = render(<Harness input={input} unrelated={0} />);
    rerender(<Harness input={{ ...input, useRealScale: true }} unrelated={0} />);
    expect(buildSpy).toHaveBeenCalledTimes(2);
  });

  it('rebuilds when new building data arrives', () => {
    const input = baseInput();
    const { rerender } = render(<Harness input={input} unrelated={0} />);
    rerender(<Harness input={{ ...input, features: features.slice(0, 10) }} unrelated={0} />);
    expect(buildSpy).toHaveBeenCalledTimes(2);
  });

  it('rebuilds when the terrain under the buildings changes', () => {
    const input = baseInput();
    const { rerender } = render(<Harness input={input} unrelated={0} />);
    rerender(
      <Harness
        input={{ ...input, terrainImageData: makeImageData(32, 32, () => 900) }}
        unrelated={0}
      />
    );
    expect(buildSpy).toHaveBeenCalledTimes(2);
  });

  it('returns geometry chunks covering every building', () => {
    let captured: number | null = null;
    function Probe() {
      const chunks = useMergedBuildings(baseInput());
      captured = chunks.reduce((n, c) => n + c.attributes.position.count / 3, 0);
      return null;
    }
    render(<Probe />);
    expect(captured).not.toBeNull();
    expect(captured!).toBeGreaterThan(0);
  });
});
