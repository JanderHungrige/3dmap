/// <reference lib="webworker" />

import { applyTerrainFilter } from './terrainFilters';
import type { FilterRequest, FilterResponse } from './terrainFilterProtocol';

/**
 * Terrain filter worker.
 *
 * Runs the (expensive) heightmap filter off the main thread so the UI stays
 * responsive regardless of terrain size or device. One worker handles exactly one
 * request: the main thread terminates it to cancel, which is the only cancellation
 * that actually works against a tight synchronous pixel loop.
 */

const ctx = self as unknown as DedicatedWorkerGlobalScope;

function post(message: FilterResponse, transfer?: Transferable[]) {
  ctx.postMessage(message, transfer ?? []);
}

ctx.onmessage = (event: MessageEvent<FilterRequest>) => {
  const { id, buffer, width, height, filterMethod } = event.data;

  try {
    // ImageData is not constructible from a raw buffer in every worker
    // environment, and the filters only read `.data` — so hand them the array.
    const imageData = {
      data: new Uint8ClampedArray(buffer),
      width,
      height,
      colorSpace: 'srgb',
    } as unknown as ImageData;

    let lastReported = -1;
    const heights = applyTerrainFilter(imageData, width, height, filterMethod, (rowsDone) => {
      // Guard against flooding the channel if the batch size ever shrinks.
      if (rowsDone === lastReported) return;
      lastReported = rowsDone;
      post({ type: 'progress', id, rowsDone, rowsTotal: height });
    });

    post({ type: 'result', id, heights }, [heights.buffer]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(
      `[terrain worker] filter "${filterMethod}" failed at ${width}x${height}`,
      error
    );
    post({ type: 'error', id, message });
  }
};
