'use client';

import { useEffect, useMemo } from 'react';
import type * as THREE from 'three';
import { BoundingBox } from './tileUtils';
import {
  buildMergedBuildings,
  disposeBuildingChunks,
  type BuildingFeature,
  type BuildingGeometryContext,
} from './buildingGeometry';

export interface MergedBuildingsInput {
  features: BuildingFeature[];
  bbox: BoundingBox;
  planeWidth: number;
  planeHeight: number;
  useRealScale: boolean;
  heightExaggeration: number;
  terrainImageData: ImageData | null;
  terrainWidth: number;
  terrainHeight: number;
}

/**
 * Merged building geometry, rebuilt only when something that changes it changes.
 *
 * Deliberately free of any react-three-fiber import so it can be exercised in a plain
 * renderer test — the memoization contract is the point of this hook, and it would
 * otherwise only be verifiable by eye in a browser.
 *
 * What is *not* in the dependency list matters as much as what is: texture type,
 * loading flags, filter method and filter progress must never reach here. Before this,
 * nothing was memoized at all, so a single filter run (~20 progress ticks) re-extruded
 * every building ~20 times.
 */
export function useMergedBuildings({
  features,
  bbox,
  planeWidth,
  planeHeight,
  useRealScale,
  heightExaggeration,
  terrainImageData,
  terrainWidth,
  terrainHeight,
}: MergedBuildingsInput): THREE.BufferGeometry[] {
  const chunks = useMemo(() => {
    const ctx: BuildingGeometryContext = {
      bbox,
      planeWidth,
      planeHeight,
      useRealScale,
      heightExaggeration,
      terrainImageData,
      terrainWidth,
      terrainHeight,
    };
    return buildMergedBuildings(features, ctx).chunks;
  }, [
    features,
    bbox,
    planeWidth,
    planeHeight,
    useRealScale,
    heightExaggeration,
    terrainImageData,
    terrainWidth,
    terrainHeight,
  ]);

  // Release a city's worth of GPU buffers when the geometry is superseded, and on
  // unmount. Nothing was disposed before this — every rebuild leaked. The cleanup
  // closes over the chunks it was created for, so it always frees the *old* set.
  //
  // Double-disposal (React StrictMode double-invokes effects in development) is
  // harmless: dispose() releases GPU resources but the geometry keeps its attribute
  // data, so the next render simply re-uploads.
  useEffect(() => () => disposeBuildingChunks(chunks), [chunks]);

  return chunks;
}
