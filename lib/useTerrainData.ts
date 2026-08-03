'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { BoundingBox, getTilesForBoundingBox, calculateZoomLevel } from './tileUtils';
import { stitchTiles } from './tileStitcher';
import { FilterMethod, applyTerrainFilter } from './terrainFilters';
import { generateHeatmapTexture } from './heatmapTexture';

export type TextureType =
  | 'satellite'
  | 'satellite-v9'
  | 'satellite-streets'
  | 'streets'
  | 'heatmap';

/** The filtered heightmap plus everything derived from it, kept together so they cannot drift. */
export interface FilteredTerrain {
  heights: Float32Array;
  width: number;
  height: number;
  minElevation: number;
  maxElevation: number;
}

export interface TerrainData {
  terrainImageData: ImageData | null;
  terrainWidth: number;
  terrainHeight: number;
  filteredTerrain: FilteredTerrain | null;
  minElevation: number;
  maxElevation: number;
  mapTexture: THREE.Texture | null;
  heatmapTexture: THREE.Texture | null;
}

/**
 * Owns terrain tile loading and filtering for both MapCanvas and CityscapeMap.
 *
 * The two components previously carried a verbatim copy of this logic each, in a
 * single effect keyed on `[bbox, textureType, filterMethod]` — so changing the map
 * style re-downloaded the terrain-RGB tiles and re-ran the filter, and the filter
 * additionally ran a second time in a follow-up effect on every load.
 *
 * Here the work is split by what it actually depends on:
 *
 *   terrain-RGB download   <- bbox
 *   visual texture         <- bbox + textureType
 *   filtered heightmap     <- terrain ImageData + filterMethod
 *   heatmap texture        <- terrain ImageData + elevation bounds
 *
 * Notably the filtered heightmap does *not* depend on heightExaggeration or
 * useRealScale, so dragging the height slider does vertex maths only.
 */
export function useTerrainData({
  bbox,
  textureType,
  filterMethod,
  onLoadingChange,
}: {
  bbox: BoundingBox | null;
  textureType: TextureType;
  filterMethod: FilterMethod;
  onLoadingChange: (loading: boolean) => void;
}): TerrainData {
  const [terrainImageData, setTerrainImageData] = useState<ImageData | null>(null);
  const [mapTexture, setMapTexture] = useState<THREE.Texture | null>(null);
  const [filteredTerrain, setFilteredTerrain] = useState<FilteredTerrain | null>(null);

  // Loading is reported by two independent async loads; count them so one
  // finishing early cannot clear the indicator while the other is still running.
  const pendingRef = useRef(0);
  const onLoadingChangeRef = useRef(onLoadingChange);
  useEffect(() => {
    onLoadingChangeRef.current = onLoadingChange;
  }, [onLoadingChange]);

  const beginLoad = useCallback(() => {
    pendingRef.current += 1;
    if (pendingRef.current === 1) onLoadingChangeRef.current(true);
  }, []);

  const endLoad = useCallback(() => {
    if (pendingRef.current === 0) return;
    pendingRef.current -= 1;
    if (pendingRef.current === 0) onLoadingChangeRef.current(false);
  }, []);

  // --- Terrain-RGB: depends on bbox only -----------------------------------
  useEffect(() => {
    if (!bbox) return;

    const token = process.env.NEXT_PUBLIC_MAPBOX_TOKEN || '';
    if (!token) {
      console.error('Mapbox token not found — cannot load terrain tiles');
      return;
    }

    let cancelled = false;
    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      endLoad();
    };

    beginLoad();

    (async () => {
      try {
        const zoom = calculateZoomLevel(bbox);
        const tiles = getTilesForBoundingBox(bbox, zoom);
        const result = await stitchTiles(tiles, bbox, 'terrain-rgb', token);
        if (cancelled) return;
        if (result.imageData) setTerrainImageData(result.imageData);
      } catch (error) {
        console.error('Error loading terrain-RGB tiles for bbox', bbox, error);
      } finally {
        settle();
      }
    })();

    return () => {
      cancelled = true;
      settle();
    };
  }, [bbox, beginLoad, endLoad]);

  // --- Visual texture: depends on bbox + textureType ------------------------
  useEffect(() => {
    if (!bbox || textureType === 'heatmap') return;

    const token = process.env.NEXT_PUBLIC_MAPBOX_TOKEN || '';
    if (!token) {
      console.error('Mapbox token not found — cannot load visual tiles');
      return;
    }

    let cancelled = false;
    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      endLoad();
    };

    beginLoad();

    (async () => {
      try {
        const zoom = calculateZoomLevel(bbox);
        const tiles = getTilesForBoundingBox(bbox, zoom);
        const result = await stitchTiles(tiles, bbox, textureType, token);
        if (cancelled) return;
        const texture = new THREE.Texture(result.canvas);
        texture.needsUpdate = true;
        // Releasing the superseded texture here is what keeps repeated style
        // switching from leaking GPU memory — `prev` is unreachable afterwards.
        setMapTexture((prev) => {
          prev?.dispose();
          return texture;
        });
      } catch (error) {
        console.error('Error loading visual tiles for style', textureType, error);
      } finally {
        settle();
      }
    })();

    return () => {
      cancelled = true;
      settle();
    };
  }, [bbox, textureType, beginLoad, endLoad]);

  // --- Filtered heightmap: depends on terrain data + filter method ----------
  // Deliberately NOT on heightExaggeration / useRealScale / textureType.
  useEffect(() => {
    if (!terrainImageData) {
      setFilteredTerrain(null);
      return;
    }

    const width = terrainImageData.width;
    const height = terrainImageData.height;

    try {
      const started = performance.now();
      const heights = applyTerrainFilter(terrainImageData, width, height, filterMethod);
      if (process.env.NODE_ENV !== 'production') {
        // Deliberate: this is the one line that makes "did the filter run again?"
        // answerable from the browser console. Every appearance is one full pass.
        console.debug(
          `[terrain] filter "${filterMethod}" ${width}x${height} — ` +
            `${(performance.now() - started).toFixed(0)} ms`
        );
      }

      let minElevation = Infinity;
      let maxElevation = -Infinity;
      for (let i = 0; i < heights.length; i++) {
        const h = heights[i];
        if (h < minElevation) minElevation = h;
        if (h > maxElevation) maxElevation = h;
      }

      setFilteredTerrain({ heights, width, height, minElevation, maxElevation });
    } catch (error) {
      console.error(
        `Error filtering terrain (${width}x${height}, method "${filterMethod}")`,
        error
      );
      setFilteredTerrain(null);
    }
  }, [terrainImageData, filterMethod]);

  const minElevation = filteredTerrain?.minElevation ?? 0;
  const maxElevation = filteredTerrain?.maxElevation ?? 0;

  // --- Heatmap texture: depends on terrain data + elevation bounds ----------
  const heatmapTexture = useMemo(() => {
    if (!terrainImageData || !filteredTerrain) return null;
    const canvas = generateHeatmapTexture(
      terrainImageData,
      terrainImageData.width,
      terrainImageData.height,
      filteredTerrain.minElevation,
      filteredTerrain.maxElevation
    );
    const texture = new THREE.Texture(canvas);
    texture.needsUpdate = true;
    return texture;
  }, [terrainImageData, filteredTerrain]);

  // Dispose the heatmap texture once it is superseded or the component unmounts.
  useEffect(() => () => heatmapTexture?.dispose(), [heatmapTexture]);

  return {
    terrainImageData,
    terrainWidth: terrainImageData?.width ?? 0,
    terrainHeight: terrainImageData?.height ?? 0,
    filteredTerrain,
    minElevation,
    maxElevation,
    mapTexture,
    heatmapTexture,
  };
}
