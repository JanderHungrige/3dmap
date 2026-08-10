/**
 * Which texture a display mode actually maps onto the terrain mesh.
 *
 * This was a three-way ternary written twice — once in `MapCanvas.tsx` and once in
 * `CityscapeMap.tsx`. Wave 3 needed a fourth branch in both, which is the point where
 * copying it again stops being defensible: the Texture dropdown is shared, so a mode that
 * resolves in one view and falls through in the other reads as a bug rather than as two
 * files drifting.
 *
 * Pure, so the mapping is testable without mounting a canvas.
 */

import type * as THREE from 'three';
import type { TextureType } from './useTerrainData';

export interface TerrainTextureSources {
  /** The fetched satellite/streets image. Null while it loads. */
  mapTexture: THREE.Texture | null;
  /** Generated from elevation bounds. Null before it is built. */
  heatmapTexture: THREE.Texture | null;
  /** The rayshader render (doc 33). Null until one has been produced. */
  reliefTexture: THREE.Texture | null;
}

/**
 * Null means "no map" — the caller renders `TERRAIN_GREY` rather than bare white.
 *
 * Note that `'relief'` resolves to null before a render exists. That is deliberate: the
 * grey model is the honest state, where showing the last satellite image under a
 * "Rayshader Relief" label would read as a completed render.
 */
export function resolveTerrainTexture(
  textureType: TextureType,
  sources: TerrainTextureSources
): THREE.Texture | null {
  switch (textureType) {
    case 'heatmap':
      return sources.heatmapTexture;
    case 'relief':
      return sources.reliefTexture;
    case 'none':
      return null;
    default:
      return sources.mapTexture;
  }
}
