'use client';

import { useEffect, useRef, useState } from 'react';
import { FilterMethod, applyTerrainFilter } from './terrainFilters';
import type { FilterRequest, FilterResponse } from './terrainFilterProtocol';

/** The filtered heightmap plus everything derived from it, kept together so they cannot drift. */
export interface FilteredTerrain {
  heights: Float32Array;
  width: number;
  height: number;
  minElevation: number;
  maxElevation: number;
}

export interface FilteredTerrainState {
  filteredTerrain: FilteredTerrain | null;
  /** 0..1 while the filter is running, null when idle. */
  filterProgress: number | null;
  /** Set when filtering failed; the caller is expected to surface it. */
  filterError: string | null;
}

function elevationBounds(heights: Float32Array): {
  minElevation: number;
  maxElevation: number;
} {
  let minElevation = Infinity;
  let maxElevation = -Infinity;
  for (let i = 0; i < heights.length; i++) {
    const h = heights[i];
    if (h < minElevation) minElevation = h;
    if (h > maxElevation) maxElevation = h;
  }
  return { minElevation, maxElevation };
}

function logFilterPass(method: FilterMethod, width: number, height: number, ms: number) {
  if (process.env.NODE_ENV === 'production') return;
  // Deliberate: this is the one line that makes "did the filter run again?"
  // answerable from the browser console. Every appearance is one full pass.
  console.debug(`[terrain] filter "${method}" ${width}x${height} — ${ms.toFixed(0)} ms`);
}

/**
 * Filter a terrain heightmap in a Web Worker, off the main thread.
 *
 * Depends on the terrain pixels and the filter method only — never on display
 * settings like height exaggeration — so a slider drag does no filtering at all.
 *
 * `beginLoad`/`endLoad` must be referentially stable (a `useCallback` with an
 * empty dependency list); they let the caller fold filtering into its own
 * loading indicator.
 */
export function useFilteredTerrain(
  terrainImageData: ImageData | null,
  filterMethod: FilterMethod,
  beginLoad: () => void,
  endLoad: () => void
): FilteredTerrainState {
  const [filteredTerrain, setFilteredTerrain] = useState<FilteredTerrain | null>(null);
  const [filterProgress, setFilterProgress] = useState<number | null>(null);
  const [filterError, setFilterError] = useState<string | null>(null);

  // Monotonic id: anything that isn't the newest request is discarded.
  const requestIdRef = useRef(0);

  useEffect(() => {
    if (!terrainImageData) {
      setFilteredTerrain(null);
      setFilterProgress(null);
      setFilterError(null);
      return;
    }

    const width = terrainImageData.width;
    const height = terrainImageData.height;
    const requestId = ++requestIdRef.current;
    const started = performance.now();

    setFilterError(null);
    setFilterProgress(0);
    beginLoad();

    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      endLoad();
    };

    const finish = (heights: Float32Array) => {
      logFilterPass(filterMethod, width, height, performance.now() - started);
      setFilteredTerrain({ heights, width, height, ...elevationBounds(heights) });
      setFilterProgress(null);
      settle();
    };

    const fail = (message: string) => {
      // Never leave the UI stuck in a loading state on a worker failure.
      console.error(
        `Error filtering terrain (${width}x${height}, method "${filterMethod}")`,
        message
      );
      setFilterError(message);
      setFilteredTerrain(null);
      setFilterProgress(null);
      settle();
    };

    const runSynchronously = () => {
      try {
        finish(applyTerrainFilter(terrainImageData, width, height, filterMethod));
      } catch (error) {
        fail(error instanceof Error ? error.message : String(error));
      }
    };

    // Fall back to synchronous filtering where Worker is unavailable (SSR, very
    // old browsers, restricted embeds). Slower and blocking, but correct.
    if (typeof Worker === 'undefined') {
      runSynchronously();
      return;
    }

    let worker: Worker;
    try {
      worker = new Worker(new URL('./terrainFilter.worker.ts', import.meta.url));
    } catch (error) {
      console.warn('Terrain filter worker unavailable, filtering synchronously', error);
      runSynchronously();
      return;
    }

    const isCurrent = () => requestIdRef.current === requestId;

    worker.onmessage = (event: MessageEvent<FilterResponse>) => {
      const message = event.data;
      // A superseded run is dropped outright — a stale result must never
      // overwrite a newer one.
      if (message.id !== requestId || !isCurrent()) return;

      if (message.type === 'progress') {
        setFilterProgress(message.rowsDone / message.rowsTotal);
      } else if (message.type === 'result') {
        finish(message.heights);
        worker.terminate();
      } else {
        fail(message.message);
        worker.terminate();
      }
    };

    worker.onerror = (event) => {
      if (!isCurrent()) return;
      fail(event.message || 'Terrain filter worker crashed');
      worker.terminate();
    };

    // Copy the pixels so the worker can own (and transfer) a buffer while the
    // component keeps its ImageData for the heatmap and building base elevations.
    const pixels = terrainImageData.data.slice();
    const request: FilterRequest = {
      id: requestId,
      buffer: pixels.buffer,
      width,
      height,
      filterMethod,
    };
    worker.postMessage(request, [pixels.buffer]);

    return () => {
      // Terminating is the only cancellation that works against a synchronous
      // pixel loop — a 'cancel' message would sit unread until the run finished.
      worker.terminate();
      settle();
    };
  }, [terrainImageData, filterMethod, beginLoad, endLoad]);

  return { filteredTerrain, filterProgress, filterError };
}
