'use client';

import { useEffect, useRef } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls, PerspectiveCamera } from '@react-three/drei';
import * as THREE from 'three';
import { BoundingBox } from '@/lib/tileUtils';
import { calculateDistanceMeters } from '@/lib/geoDistance';
import { FilterMethod } from '@/lib/terrainFilters';
import { heatmapColorCss } from '@/lib/heatmapTexture';
import { useTerrainData, TextureType, FilteredTerrain } from '@/lib/useTerrainData';
import { resolveTerrainTexture } from '@/lib/terrainTexture';
import { CanvasControls, type CanvasExports } from './CanvasControls';
import { ReliefCapabilityProbe } from './ReliefCapabilityProbe';
import { TERRAIN_GREY } from '@/lib/displayColors';
import { TerrainFilterStatus } from './TerrainFilterStatus';

interface MapCanvasProps {
  bbox: BoundingBox | null;
  textureType: TextureType;
  heightExaggeration: number;
  autoRotate: boolean;
  meshResolution: 128 | 256 | 512 | 1024;
  filterMethod: FilterMethod;
  useRealScale: boolean;
  /** The rayshader render (doc 33). Null until one has been produced. */
  reliefTexture?: THREE.Texture | null;
  /** This renderer's WebGL texture ceiling, for the quality ladder (doc 32). */
  onMaxTextureSize?: (limit: number) => void;
  /** The filtered heightmap, lifted so the relief pipeline can send it (doc 33). */
  onTerrainReady?: (terrain: FilteredTerrain | null) => void;
  onUseRealScaleChange: (value: boolean) => void;
  onLoadingChange: (loading: boolean) => void;
  onExportReady: (exports: CanvasExports) => void;
}

function TerrainMesh({
  bbox,
  textureType,
  heightExaggeration,
  meshResolution,
  useRealScale,
  mapTexture,
  heatmapTexture,
  reliefTexture,
  filteredTerrain,
}: {
  bbox: BoundingBox;
  textureType: TextureType;
  heightExaggeration: number;
  meshResolution: 128 | 256 | 512 | 1024;
  useRealScale: boolean;
  mapTexture: THREE.Texture | null;
  heatmapTexture: THREE.Texture | null;
  reliefTexture: THREE.Texture | null;
  filteredTerrain: FilteredTerrain | null;
}) {
  const meshRef = useRef<THREE.Mesh>(null);
  const invalidate = useThree((state) => state.invalidate);

  // Calculate plane dimensions based on bounding box (approximate)
  const lonDiff = bbox.maxLon - bbox.minLon;
  const latDiff = bbox.maxLat - bbox.minLat;
  // Use average of lat/lon for aspect ratio (rough approximation)
  const planeWidth = 10;
  const planeHeight = 10 * (latDiff / lonDiff);

  // Calculate real-world distances in meters
  const avgLat = (bbox.minLat + bbox.maxLat) / 2;
  const horizontalDistanceMeters = calculateDistanceMeters(
    bbox.minLon, avgLat,
    bbox.maxLon, avgLat
  );

  // Create geometry dynamically based on resolution
  // Null-initialised on purpose: `useRef(new THREE.PlaneGeometry(...))` evaluates
  // its argument on *every* render and throws the result away, allocating up to
  // ~1M vertices per render. The effect below owns creation.
  const geometryRef = useRef<THREE.PlaneGeometry | null>(null);

  // Recreate geometry when resolution changes
  useEffect(() => {
    if (geometryRef.current) {
      geometryRef.current.dispose();
    }
    geometryRef.current = new THREE.PlaneGeometry(
      planeWidth,
      planeHeight,
      meshResolution,
      meshResolution
    );

    // Update mesh geometry reference
    if (meshRef.current) {
      meshRef.current.geometry = geometryRef.current;
    }

    // frameloop is "demand": nothing repaints unless we ask.
    invalidate();
  }, [meshResolution, planeWidth, planeHeight, invalidate]);

  // True vertex displacement. The filtered heightmap arrives ready-made from
  // useTerrainData, so this effect only ever does vertex maths — a height-slider
  // drag re-runs the loop below and nothing else.
  useEffect(() => {
    if (!meshRef.current || !filteredTerrain || !geometryRef.current) return;

    const geometry = geometryRef.current;
    const positions = geometry.attributes.position.array as Float32Array;
    const segments = meshResolution;

    const {
      heights: filteredHeights,
      width: terrainWidth,
      height: terrainHeight,
      minElevation: minElev,
      maxElevation: maxElev,
    } = filteredTerrain;

    const elevationRange = maxElev - minElev;

    // Calculate base scale based on whether real-world scale is enabled
    let baseScale: number;
    if (useRealScale) {
      // True 1:1 real-world scale: match the horizontal scale factor
      // Horizontal scale: horizontalDistanceMeters meters → planeWidth units
      // So: 1 meter horizontally = planeWidth / horizontalDistanceMeters units
      // For true 1:1, vertical should match: 1 meter elevation = planeWidth / horizontalDistanceMeters units
      if (horizontalDistanceMeters > 0) {
        const horizontalScaleFactor = planeWidth / horizontalDistanceMeters;
        baseScale = horizontalScaleFactor; // This ensures 1:1 real-world proportion
      } else {
        // Fallback if distance calculation fails
        baseScale = 0.1;
      }
    } else {
      // Scaled for visibility: elevation range scaled to 25% of plane width
      const targetElevationUnits = planeWidth * 0.25;
      baseScale = elevationRange > 0
        ? targetElevationUnits / elevationRange
        : 0.01;
    }

    // Apply true vertex displacement using filtered heights with bilinear sampling
    // Helper function to sample filtered height at pixel coordinates
    const sampleHeight = (x: number, y: number): number => {
      const px = Math.max(0, Math.min(Math.floor(x), terrainWidth - 1));
      const py = Math.max(0, Math.min(Math.floor(y), terrainHeight - 1));
      return filteredHeights[py * terrainWidth + px];
    };

    for (let i = 0; i < positions.length / 3; i++) {
      const vertexX = i % (segments + 1);
      const vertexY = Math.floor(i / (segments + 1));

      // Calculate UV coordinates (0 to 1)
      const u = vertexX / segments;
      const v = vertexY / segments;

      // Map UV to terrain image coordinates with bilinear sampling
      const terrainX = u * (terrainWidth - 1);
      const terrainY = v * (terrainHeight - 1);

      // Bilinear interpolation for smooth sampling
      const x0 = Math.floor(terrainX);
      const y0 = Math.floor(terrainY);
      const x1 = Math.min(x0 + 1, terrainWidth - 1);
      const y1 = Math.min(y0 + 1, terrainHeight - 1);

      const fx = terrainX - x0;
      const fy = terrainY - y0;

      // Sample four surrounding pixels from filtered heights
      const h00 = sampleHeight(x0, y0);
      const h10 = sampleHeight(x1, y0);
      const h01 = sampleHeight(x0, y1);
      const h11 = sampleHeight(x1, y1);

      // Bilinear interpolation
      const h0 = h00 * (1 - fx) + h10 * fx;
      const h1 = h01 * (1 - fx) + h11 * fx;
      const elevationMeters = h0 * (1 - fy) + h1 * fy;

      // Scale and apply exaggeration
      let elevation: number;
      if (useRealScale) {
        // Real scale: use actual elevation in meters, offset from sea level
        elevation = elevationMeters * baseScale * heightExaggeration;
      } else {
        // Normalized scale: offset from minimum elevation
        const normalizedElevation = elevationMeters - minElev;
        elevation = normalizedElevation * baseScale * heightExaggeration;
      }

      positions[i * 3 + 2] = elevation;
    }

    geometry.attributes.position.needsUpdate = true;
    geometry.computeVertexNormals(); // Crucial for proper lighting/shadows
    geometry.computeBoundingBox();

    invalidate();
  }, [
    filteredTerrain,
    heightExaggeration,
    planeWidth,
    meshResolution,
    useRealScale,
    horizontalDistanceMeters,
    invalidate,
  ]);

  // 'none' resolves to no map at all — otherwise a previously loaded satellite
  // texture would keep showing after switching to the grey model.
  const texture = resolveTerrainTexture(textureType, {
    mapTexture,
    heatmapTexture,
    reliefTexture,
  });

  if (texture) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
  }

  // A swapped texture is not a React render the demand loop knows about.
  useEffect(() => {
    invalidate();
  }, [texture, invalidate]);

  return (
    <mesh
      ref={meshRef}
      rotation={[-Math.PI / 2, 0, 0]}
      receiveShadow
      castShadow
      geometry={geometryRef.current ?? undefined}
      userData={{ isTerrain: true }}
    >
      <meshStandardMaterial
        // Remounted when the map appears or disappears. Passing `undefined` does not
        // clear an already-set material property, and adding/removing a map changes the
        // shader program — so a plain prop update leaves the old texture on screen.
        // Swaps *between* textures keep the same material and just rebind the sampler.
        key={texture ? 'textured' : 'flat'}
        map={texture}
        // White leaves a mapped texture untouched (color multiplies the map); with no
        // map it would render bare white, so the grey model gets an explicit tone.
        color={texture ? 0xffffff : TERRAIN_GREY}
        roughness={0.7}
        metalness={0.1}
        side={THREE.DoubleSide}
      />
    </mesh>
  );
}

// Component to reset camera when scale changes
function CameraReset({ useRealScale }: { useRealScale: boolean }) {
  const { camera, invalidate } = useThree();
  const prevScaleRef = useRef(useRealScale);

  useEffect(() => {
    if (prevScaleRef.current !== useRealScale) {
      // Reset camera to center position when scale mode changes
      camera.position.set(0, 8, 8);
      camera.lookAt(0, 0, 0);
      prevScaleRef.current = useRealScale;
      invalidate();
    }
  }, [useRealScale, camera, invalidate]);

  return null;
}

export default function MapCanvas({
  bbox,
  textureType,
  heightExaggeration,
  autoRotate,
  meshResolution,
  filterMethod,
  useRealScale,
  reliefTexture = null,
  onMaxTextureSize,
  onTerrainReady,
  onUseRealScaleChange,
  onLoadingChange,
  onExportReady,
}: MapCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // One hook owns tile loading and filtering for both canvases. Terrain-RGB is
  // keyed on bbox alone, the visual texture on bbox + textureType, and the
  // filtered heightmap on the terrain data + filterMethod — so switching map
  // style no longer re-downloads terrain or re-runs the filter.
  const {
    terrainImageData,
    filteredTerrain,
    minElevation,
    maxElevation,
    mapTexture,
    heatmapTexture,
    filterProgress,
    filterError,
  } = useTerrainData({ bbox, textureType, filterMethod, onLoadingChange });

  // The relief service is handed this exact array (doc 30), so shading and geometry
  // cannot disagree. It lives here; the pipeline that sends it lives in page.tsx.
  useEffect(() => {
    onTerrainReady?.(filteredTerrain);
  }, [filteredTerrain, onTerrainReady]);

  return (
    <div className="w-full h-full relative">
      <TerrainFilterStatus progress={filterProgress} error={filterError} />
      {/* Heatmap Legend */}
      {textureType === 'heatmap' && terrainImageData && (() => {
        const elevationRange = maxElevation - minElevation;
        const numIntervals = 7; // Reduced from 9 to fit without scrolling

        // Generate elevation intervals (quartiles and key points) - reversed order (highest first)
        const intervals = Array.from({ length: numIntervals }, (_, i) => {
          const ratio = i / (numIntervals - 1);
          const elevation = minElevation + (ratio * elevationRange);
          const normalized = elevationRange > 0 ? ratio : 0.5;
          return {
            elevation,
            normalized,
            color: heatmapColorCss(normalized),
            isKeyPoint: i === 0 || i === Math.floor(numIntervals / 2) || i === numIntervals - 1
          };
        }).reverse(); // Reverse to show highest first

        // Calculate quartiles
        const q1 = minElevation + elevationRange * 0.25;
        const q2 = minElevation + elevationRange * 0.5;
        const q3 = minElevation + elevationRange * 0.75;

        return (
          <div className="absolute left-4 top-[68px] z-30 glass rounded-lg p-3 shadow-2xl min-w-[240px] max-w-[260px]">
            <div className="text-white font-bold mb-2 text-sm border-b border-white/20 pb-1.5">
              Elevation Heatmap
            </div>

            {/* Compact color gradient bar with elevation markers */}
            <div className="mb-2.5">
              <div className="flex justify-between text-[10px] text-white/90 mb-1 font-medium">
                <span>{maxElevation.toFixed(0)} m</span>
                <span>{q2.toFixed(0)} m</span>
                <span>{minElevation.toFixed(0)} m</span>
              </div>
              <div className="w-full h-5 rounded overflow-hidden border border-white/30 shadow-inner">
                <div className="w-full h-full bg-gradient-to-r from-red-500 via-cyan-500 to-blue-500"></div>
              </div>
              <div className="flex justify-between text-[9px] text-white/60 mt-0.5">
                <span>High</span>
                <span>Medium</span>
                <span>Low</span>
              </div>
            </div>

            {/* Compact elevation intervals with color swatches - highest to lowest */}
            <div className="mb-2.5">
              <div className="text-white text-[10px] font-semibold mb-1">Elevation:</div>
              <div className="space-y-0.5">
                {intervals.map((interval, idx) => {
                  const isFirst = idx === 0; // Highest (now first)
                  const isLast = idx === intervals.length - 1; // Lowest (now last)
                  const isQ1 = Math.abs(interval.elevation - q1) < elevationRange * 0.08;
                  const isQ2 = Math.abs(interval.elevation - q2) < elevationRange * 0.08;
                  const isQ3 = Math.abs(interval.elevation - q3) < elevationRange * 0.08;

                  let label = '';
                  if (isFirst) label = 'Max';
                  else if (isLast) label = 'Min';
                  else if (isQ1) label = 'Q1';
                  else if (isQ2) label = 'Q2';
                  else if (isQ3) label = 'Q3';

                  return (
                    <div key={idx} className="flex items-center gap-2 py-0.5">
                      <div
                        className="w-4 h-4 rounded border border-white/40 flex-shrink-0"
                        style={{ backgroundColor: interval.color }}
                        title={`Elevation: ${interval.elevation.toFixed(1)} m`}
                      ></div>
                      <div className="flex-1 min-w-0 flex items-center justify-between">
                        <span className="text-white text-[10px] font-medium">
                          {interval.elevation.toFixed(0)} m
                        </span>
                        {label && (
                          <span className="text-white/70 text-[9px] bg-white/10 px-1 py-0 rounded">
                            {label}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Compact statistical summary */}
            <div className="pt-2 border-t border-white/20">
              <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[9px] text-white/80">
                <div>
                  <span className="text-white/60">Range:</span>{' '}
                  <span className="font-medium">{elevationRange.toFixed(0)} m</span>
                </div>
                <div>
                  <span className="text-white/60">Mean:</span>{' '}
                  <span className="font-medium">{(minElevation + elevationRange / 2).toFixed(0)} m</span>
                </div>
                <div>
                  <span className="text-white/60">Min:</span>{' '}
                  <span className="font-medium">{minElevation.toFixed(0)} m</span>
                </div>
                <div>
                  <span className="text-white/60">Max:</span>{' '}
                  <span className="font-medium">{maxElevation.toFixed(0)} m</span>
                </div>
              </div>
              <div className="mt-1.5 pt-1.5 border-t border-white/10 text-[9px] text-white/50">
                Red (high) → Blue (low)
              </div>
            </div>
          </div>
        );
      })()}
      <Canvas
        ref={canvasRef}
        shadows
        frameloop={autoRotate ? 'always' : 'demand'}
        gl={{ antialias: true }}
        className="bg-gradient-to-b from-black via-gray-900 to-black"
      >
        <PerspectiveCamera makeDefault position={[0, 8, 8]} fov={50} />

        <CameraReset useRealScale={useRealScale} />

        <ambientLight intensity={0.4} />
        <directionalLight
          position={[10, 10, 5]}
          intensity={1}
          castShadow
          shadow-mapSize-width={2048}
          shadow-mapSize-height={2048}
        />
        <directionalLight position={[-10, 5, -5]} intensity={0.3} />

        {bbox && terrainImageData && (
          <>
            <TerrainMesh
              bbox={bbox}
              textureType={textureType}
              heightExaggeration={heightExaggeration}
              meshResolution={meshResolution}
              useRealScale={useRealScale}
              mapTexture={mapTexture}
              heatmapTexture={heatmapTexture}
              reliefTexture={reliefTexture}
              filteredTerrain={filteredTerrain}
            />
            <CanvasControls onExportReady={onExportReady} />
            {onMaxTextureSize && <ReliefCapabilityProbe onMaxTextureSize={onMaxTextureSize} />}
          </>
        )}

        <OrbitControls
          autoRotate={autoRotate}
          autoRotateSpeed={0.5}
          enablePan={true}
          enableZoom={true}
          minDistance={3}
          maxDistance={20}
          mouseButtons={{
            LEFT: THREE.MOUSE.ROTATE,
            MIDDLE: THREE.MOUSE.DOLLY,
            RIGHT: THREE.MOUSE.PAN
          }}
        />
      </Canvas>
    </div>
  );
}

