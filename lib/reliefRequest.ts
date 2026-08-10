/**
 * The producer of the relief wire format.
 *
 * Doc 20 defined the format and doc 29 built the client that sends it, but nothing ever
 * wrote one: `packHeights` had no caller outside its own test, nothing encoded its RGBA
 * to PNG bytes, and `metersPerPixel` — required by the sidecar validator and used as
 * rayshader's `zscale` — was computed nowhere in the app.
 *
 * Everything here is pure apart from the encoder, which is injected. jsdom has no canvas,
 * so an encoder reached through `document.createElement` would put the whole export path
 * beyond the reach of the test suite — the same reason `createReliefClient` takes `fetch`
 * and `sleep` as arguments.
 */

import { packHeights } from './heightmapCodec';
import { metersPerPixelForBbox } from './geoDistance';
import type { ReliefMeta } from './reliefClient';
import type { FilteredTerrain } from './useFilteredTerrain';
import type { BoundingBox } from './tileUtils';

/** Turns packed RGBA into PNG bytes. Lossless, and it must not touch alpha. */
export type PngEncoder = (
  rgba: Uint8ClampedArray,
  width: number,
  height: number
) => Promise<Blob>;

export interface ReliefRequestInput {
  /** The array the mesh is displaced from — passed through unchanged, never resampled. */
  terrain: FilteredTerrain;
  bbox: BoundingBox;
  /** Bumped when the shading changes; the service folds it into the cache key. */
  renderVersion: string;
}

export interface ReliefRequest {
  heightmapPng: Blob;
  meta: ReliefMeta;
}

/**
 * Encode packed elevations as PNG in the browser.
 *
 * `OffscreenCanvas` first: a 1500² grid is ~9 M pixels, and the initiative requires
 * navigation to stay smooth, so the encode should not sit on the main thread when the
 * platform offers an alternative.
 *
 * Two properties are load-bearing rather than incidental. Alpha stays 255, because a
 * translucent pixel is premultiplied and the elevation payload is destroyed. And the
 * format stays PNG, because these bytes are data wearing an image's clothes — a JPEG
 * would quantise elevations into terraces.
 */
export const encodePngViaCanvas: PngEncoder = async (rgba, width, height) => {
  // The cast is TS's SharedArrayBuffer variance, not a real ambiguity — the same one
  // `submitRender` documents for Blob parts. `packHeights` always allocates its own
  // Uint8ClampedArray, so the buffer is never shared.
  const image = new ImageData(rgba as unknown as ImageDataArray, width, height);

  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('reliefRequest: OffscreenCanvas 2d context unavailable');
    ctx.putImageData(image, 0, 0);
    return canvas.convertToBlob({ type: 'image/png' });
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('reliefRequest: canvas 2d context unavailable');
  ctx.putImageData(image, 0, 0);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      // A null blob is the documented failure of toBlob; returning an empty Blob here
      // would ship a zero-byte heightmap that only fails three minutes into a render.
      if (blob) resolve(blob);
      else reject(new Error('reliefRequest: canvas.toBlob produced no blob'));
    }, 'image/png');
  });
};

/**
 * Turn the app's filtered heightmap into exactly what `submitRender()` expects.
 *
 * `packHeights` validates the array against its declared dimensions and derives
 * `minElevation` and `scale` adaptively; `HeightmapMeta` and `ReliefMeta` are
 * structurally identical, so the meta travels on without an adapter that could drift.
 */
export async function buildReliefRequest(
  input: ReliefRequestInput,
  encode: PngEncoder = encodePngViaCanvas
): Promise<ReliefRequest> {
  const { terrain, bbox, renderVersion } = input;

  const packed = packHeights(terrain.heights, terrain.width, terrain.height, {
    metersPerPixel: metersPerPixelForBbox(bbox, terrain.width),
    renderVersion,
  });

  const heightmapPng = await encode(packed.rgba, packed.meta.width, packed.meta.height);

  return { heightmapPng, meta: packed.meta };
}
