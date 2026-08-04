import type { FilterMethod } from './terrainFilters';

/**
 * Message contract between the main thread and the terrain filter worker.
 *
 * Kept in its own module (no DOM, no worker globals) so both sides import the
 * same types and neither pulls the other's environment in.
 */

export interface FilterRequest {
  /** Identifies this run so a superseded result can be recognised and dropped. */
  id: number;
  /** Terrain-RGB pixels — a copy of ImageData.data, transferred to the worker. */
  buffer: ArrayBuffer;
  width: number;
  height: number;
  filterMethod: FilterMethod;
}

export type FilterResponse =
  | { type: 'progress'; id: number; rowsDone: number; rowsTotal: number }
  | { type: 'result'; id: number; heights: Float32Array }
  | { type: 'error'; id: number; message: string };
