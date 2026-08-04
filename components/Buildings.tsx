'use client';

import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber';
import { useMergedBuildings, type MergedBuildingsInput } from '@/lib/useMergedBuildings';
import { BUILDING_GREY } from '@/lib/displayColors';

/**
 * All the cityscape's buildings as a handful of merged meshes sharing one material.
 *
 * This replaces one `<mesh>` + one `ExtrudeGeometry` + one material *per building*.
 * At Lower Manhattan scale that was 10,540 meshes — 21,080 draw calls per frame with
 * the shadow pass — for 324,708 triangles. The merged form draws the identical
 * triangles in 8.
 *
 * Equally important: the geometry is memoized on exactly the inputs that change it.
 * Previously nothing was memoized, so *any* re-render of CityscapeMap re-extruded every
 * building (~120 ms a time). Wave 1's filter progress ticks made that acute — roughly
 * 20 re-renders per filter run.
 */
export function Buildings(props: MergedBuildingsInput) {
  const invalidate = useThree((state) => state.invalidate);

  // One material for the whole city — identical settings to the per-building version.
  const material = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: BUILDING_GREY,
        roughness: 0.7,
        metalness: 0.1,
      }),
    []
  );

  // The shared material outlives every geometry rebuild, so it is only released when
  // the cityscape itself goes away.
  useEffect(() => () => material.dispose(), [material]);

  const chunks = useMergedBuildings(props);

  // frameloop is "demand" (Wave 1): swapped geometry is not a repaint on its own.
  useEffect(() => {
    invalidate();
  }, [chunks, material, invalidate]);

  return (
    <group userData={{ isBuildings: true }}>
      {chunks.map((geometry, i) => (
        <mesh key={i} geometry={geometry} material={material} castShadow receiveShadow />
      ))}
    </group>
  );
}
