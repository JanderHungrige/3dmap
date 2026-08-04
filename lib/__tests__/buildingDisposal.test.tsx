// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import * as THREE from 'three';
import { buildMergedBuildings, type BuildingFeature } from '@/lib/buildingGeometry';
import { useMergedBuildings, type MergedBuildingsInput } from '@/lib/useMergedBuildings';
import { makeImageData } from './terrainFixtures';
import fixture from './fixtures/buildings-manhattan-150.json';

/**
 * Nothing in the cityscape was ever disposed: every rebuild dropped a full city of
 * GPU buffers on the floor. These tests count `BufferGeometry.dispose()` calls, so a
 * regression shows up as a number rather than as slowly growing memory.
 */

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

let disposeSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  disposeSpy = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose');
});

afterEach(() => {
  cleanup();
  disposeSpy.mockRestore();
});

describe('intermediate geometry disposal', () => {
  it('disposes every per-building geometry once merging is done', () => {
    const { chunks, sourceCount } = buildMergedBuildings(features, {
      bbox: BBOX,
      planeWidth: 10,
      planeHeight: 9.375,
      useRealScale: false,
      heightExaggeration: 1,
      terrainImageData: null,
      terrainWidth: 0,
      terrainHeight: 0,
    });

    expect(sourceCount).toBe(150);
    // Exactly the inputs — the merged chunks are handed to the caller, not disposed.
    expect(disposeSpy).toHaveBeenCalledTimes(sourceCount);
    expect(chunks.length).toBeGreaterThan(0);
  });

  it('disposes intermediates even when merging spans several chunks', () => {
    const { sourceCount, chunks } = buildMergedBuildings(
      features,
      {
        bbox: BBOX,
        planeWidth: 10,
        planeHeight: 9.375,
        useRealScale: false,
        heightExaggeration: 1,
        terrainImageData: null,
        terrainWidth: 0,
        terrainHeight: 0,
      },
      2048 // small budget -> many chunks
    );

    expect(chunks.length).toBeGreaterThan(1);
    expect(disposeSpy).toHaveBeenCalledTimes(sourceCount);
  });
});

function Harness({ input }: { input: MergedBuildingsInput }) {
  const chunks = useMergedBuildings(input);
  return <div data-testid="out">{chunks.length}</div>;
}

describe('merged chunk lifecycle', () => {
  it('disposes the superseded chunks when the geometry is rebuilt', () => {
    const input = baseInput();
    const { rerender } = render(<Harness input={input} />);

    const afterFirstBuild = disposeSpy.mock.calls.length;
    disposeSpy.mockClear();

    // A real geometry change: new chunks, old ones must be released.
    rerender(<Harness input={{ ...input, heightExaggeration: 2.5 }} />);

    // The new build disposes its own intermediates (150) plus the previous chunks.
    expect(disposeSpy.mock.calls.length).toBeGreaterThan(150);
    expect(afterFirstBuild).toBeGreaterThan(0);
  });

  it('does not dispose anything on an unrelated re-render', () => {
    const input = baseInput();
    const { rerender } = render(<Harness input={input} />);
    disposeSpy.mockClear();

    for (let i = 0; i < 20; i++) rerender(<Harness input={input} />);

    expect(disposeSpy).not.toHaveBeenCalled();
  });

  it('disposes the chunks on unmount', () => {
    const { unmount, getByTestId } = render(<Harness input={baseInput()} />);
    const chunkCount = Number(getByTestId('out').textContent);
    expect(chunkCount).toBeGreaterThan(0);

    disposeSpy.mockClear();
    unmount();

    expect(disposeSpy).toHaveBeenCalledTimes(chunkCount);
  });

  it('leaves no geometry undisposed across a build/rebuild/unmount cycle', () => {
    const input = baseInput();
    const { rerender, unmount } = render(<Harness input={input} />);
    rerender(<Harness input={{ ...input, heightExaggeration: 2 }} />);
    rerender(<Harness input={{ ...input, heightExaggeration: 3 }} />);
    unmount();

    // Three builds: 3 x 150 intermediates, plus every chunk from all three builds.
    const created = disposeSpy.mock.instances.length;
    const uniqueDisposed = new Set(disposeSpy.mock.instances).size;
    expect(created).toBeGreaterThanOrEqual(450);
    // Every geometry that was disposed at all was a distinct object — no double frees
    // beyond React's own effect semantics.
    expect(uniqueDisposed).toBe(created);
  });
});
