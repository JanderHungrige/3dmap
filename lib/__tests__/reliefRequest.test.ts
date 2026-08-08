/**
 * The producer side of the wire format — the thing that did not exist before wave 3.
 *
 * The encoder is injected, so these tests run in plain Node with `pngjs` standing in for
 * the browser canvas. That is not a convenience: jsdom has no canvas implementation, so
 * an encoder reached through `document.createElement` would make this whole path
 * untestable. The production encoder is exercised by the alignment proof (doc 34).
 */
import { describe, it, expect } from 'vitest';
import { PNG } from 'pngjs';
import { buildReliefRequest, type PngEncoder } from '../reliefRequest';
import { unpackHeights, MAX_ROUND_TRIP_ERROR_M } from '../heightmapCodec';
import type { FilteredTerrain } from '../useFilteredTerrain';

const BBOX = { minLon: 8.5, minLat: 47.35, maxLon: 8.6, maxLat: 47.45 };

/** Stands in for the browser canvas: same contract, real PNG bytes. */
const pngjsEncoder: PngEncoder = async (rgba, width, height) => {
  const png = new PNG({ width, height });
  png.data = Buffer.from(rgba.buffer, rgba.byteOffset, rgba.length);
  // Cast for the same SharedArrayBuffer variance reliefClient.ts documents: a Buffer is
  // always a valid BlobPart at runtime.
  return new Blob([PNG.sync.write(png) as unknown as BlobPart], { type: 'image/png' });
};

/** An asymmetric ramp — a symmetric fixture hides transposes. */
function terrain(width: number, height: number): FilteredTerrain {
  const heights = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) heights[y * width + x] = 100 + x * 2 + y * 7;
  }
  return {
    heights,
    width,
    height,
    minElevation: 100,
    maxElevation: 100 + (width - 1) * 2 + (height - 1) * 7,
  };
}

async function decode(blob: Blob): Promise<{ width: number; height: number; rgba: Uint8ClampedArray }> {
  const png = PNG.sync.read(Buffer.from(await blob.arrayBuffer()));
  return { width: png.width, height: png.height, rgba: new Uint8ClampedArray(png.data) };
}

describe('buildReliefRequest', () => {
  it('produces a png blob and a meta the sidecar validator accepts', async () => {
    const req = await buildReliefRequest(
      { terrain: terrain(8, 5), bbox: BBOX, renderVersion: 'v1' },
      pngjsEncoder
    );

    expect(req.heightmapPng.type).toBe('image/png');
    expect(req.meta.width).toBe(8);
    expect(req.meta.height).toBe(5);
    expect(req.meta.renderVersion).toBe('v1');
    // Every field R checks for finiteness (scripts/r/heightmap.R:30).
    for (const field of ['width', 'height', 'minElevation', 'scale', 'metersPerPixel'] as const) {
      expect(Number.isFinite(req.meta[field])).toBe(true);
    }
    expect(req.meta.metersPerPixel).toBeGreaterThan(0);
  });

  it('round-trips elevations through the png within the codec tolerance', async () => {
    const source = terrain(16, 11);
    const req = await buildReliefRequest(
      { terrain: source, bbox: BBOX, renderVersion: 'v1' },
      pngjsEncoder
    );

    const { rgba } = await decode(req.heightmapPng);
    const recovered = unpackHeights(rgba, req.meta);

    expect(recovered.length).toBe(source.heights.length);
    for (let i = 0; i < recovered.length; i++) {
      expect(Math.abs(recovered[i] - source.heights[i])).toBeLessThanOrEqual(
        MAX_ROUND_TRIP_ERROR_M
      );
    }
  });

  it('preserves row order — row 0 stays north through the encode', async () => {
    // North row is the lowest ground here, so a vertical flip is detectable.
    const source = terrain(6, 4);
    const req = await buildReliefRequest(
      { terrain: source, bbox: BBOX, renderVersion: 'v1' },
      pngjsEncoder
    );

    const { rgba } = await decode(req.heightmapPng);
    const recovered = unpackHeights(rgba, req.meta);

    const firstRow = recovered[0];
    const lastRow = recovered[(source.height - 1) * source.width];
    expect(firstRow).toBeLessThan(lastRow);
    expect(firstRow).toBeCloseTo(source.heights[0], 1);
  });

  it('keeps every alpha byte opaque, or the payload is corrupted', async () => {
    const req = await buildReliefRequest(
      { terrain: terrain(9, 7), bbox: BBOX, renderVersion: 'v1' },
      pngjsEncoder
    );
    const { rgba } = await decode(req.heightmapPng);
    for (let o = 3; o < rgba.length; o += 4) expect(rgba[o]).toBe(255);
  });

  it('derives metersPerPixel from the bbox and the grid width, not the mesh resolution', async () => {
    const wide = await buildReliefRequest(
      { terrain: terrain(64, 8), bbox: BBOX, renderVersion: 'v1' },
      pngjsEncoder
    );
    const narrow = await buildReliefRequest(
      { terrain: terrain(32, 8), bbox: BBOX, renderVersion: 'v1' },
      pngjsEncoder
    );
    expect(narrow.meta.metersPerPixel).toBeCloseTo(2 * wide.meta.metersPerPixel, 9);
  });

  it('is byte-identical for identical input, so the cache can actually hit', async () => {
    const source = terrain(12, 9);
    const a = await buildReliefRequest(
      { terrain: source, bbox: BBOX, renderVersion: 'v1' },
      pngjsEncoder
    );
    const b = await buildReliefRequest(
      { terrain: source, bbox: BBOX, renderVersion: 'v1' },
      pngjsEncoder
    );
    expect(Buffer.from(await a.heightmapPng.arrayBuffer()).equals(
      Buffer.from(await b.heightmapPng.arrayBuffer())
    )).toBe(true);
    expect(a.meta).toEqual(b.meta);
  });

  it('refuses a terrain whose array does not match its declared dimensions', async () => {
    const broken = { ...terrain(8, 5), width: 9 };
    await expect(
      buildReliefRequest({ terrain: broken, bbox: BBOX, renderVersion: 'v1' }, pngjsEncoder)
    ).rejects.toThrow();
  });

  it('surfaces an encoder failure instead of returning an empty blob', async () => {
    const failing: PngEncoder = async () => {
      throw new Error('canvas is unavailable');
    };
    await expect(
      buildReliefRequest({ terrain: terrain(4, 4), bbox: BBOX, renderVersion: 'v1' }, failing)
    ).rejects.toThrow(/canvas is unavailable/);
  });
});
