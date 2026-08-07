import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BoundingBox } from './tileUtils';

/**
 * Building geometry construction, extracted from CityscapeMap's render path.
 *
 * Previously every building was a `<mesh>` with its own `ExtrudeGeometry` and its own
 * material, all built inline in JSX. For a dense city that is ~10,500 meshes — 21,000
 * draw calls per frame once the shadow pass is counted, for ~325,000 triangles. Here
 * the same geometry is produced outside React and merged into a handful of chunks, so
 * the renderer issues a couple of draw calls instead.
 *
 * The maths is deliberately unchanged from the per-building version, including the
 * Z inversion for the rotated coordinate system and the (approximate) metres-per-degree
 * scale factor, so the rendered image is identical.
 */

export interface BuildingFeature {
  geometry: {
    type: 'Polygon' | 'MultiPolygon';
    coordinates: number[][][];
  };
  properties: {
    height?: number;
    render_height?: number;
    [key: string]: unknown;
  };
}

export interface BuildingGeometryContext {
  bbox: BoundingBox;
  planeWidth: number;
  planeHeight: number;
  useRealScale: boolean;
  heightExaggeration: number;
  /** Raw Terrain-RGB pixels — buildings sit on unfiltered ground, as before. */
  terrainImageData: ImageData | null;
  terrainWidth: number;
  terrainHeight: number;
}

/**
 * Default merge batch size, in vertices.
 *
 * Chunking exists purely to keep some frustum-culling granularity — *not* to stay under
 * the 16-bit index limit, which does not apply here: `ExtrudeGeometry` output is
 * non-indexed, so a merged chunk has no index buffer to overflow.
 *
 * A dense city (Lower Manhattan, ~325k triangles ≈ 975k vertices) lands in 4 chunks at
 * this size, i.e. 8 draw calls once the shadow pass is counted.
 */
export const DEFAULT_MAX_VERTICES_PER_CHUNK = 262_144;

/**
 * Convert lat/lon to 3D coordinates - matches terrain mapping
 */
export function latLonTo3D(
  lon: number,
  lat: number,
  bbox: BoundingBox,
  planeWidth: number,
  planeHeight: number
): [number, number] {
  const u = (lon - bbox.minLon) / (bbox.maxLon - bbox.minLon);
  const v = (lat - bbox.minLat) / (bbox.maxLat - bbox.minLat);
  const x = (u - 0.5) * planeWidth;
  const z = (0.5 - v) * planeHeight;
  return [x, z];
}

/**
 * Convert GeoJSON polygon to Three.js Shape.
 *
 * `invertZ` mirrors the Y axis of the 2D shape: the mesh is rotated -90° about X, so
 * local +Y maps to world -Z, and latLonTo3D already returns negative Z for north.
 */
export function polygonToShape(
  coordinates: number[][][],
  bbox: BoundingBox,
  planeWidth: number,
  planeHeight: number,
  invertZ: boolean = false
): THREE.Shape {
  const shape = new THREE.Shape();

  coordinates.forEach((ring, ringIndex) => {
    if (ring.length === 0) return;

    const points: THREE.Vector2[] = [];
    for (let i = 0; i < ring.length; i++) {
      const [lon, lat] = ring[i];
      const [x, z] = latLonTo3D(lon, lat, bbox, planeWidth, planeHeight);
      points.push(new THREE.Vector2(x, invertZ ? -z : z));
    }

    if (ringIndex === 0) {
      shape.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) shape.lineTo(points[i].x, points[i].y);
      shape.lineTo(points[0].x, points[0].y);
    } else {
      const hole = new THREE.Path();
      hole.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) hole.lineTo(points[i].x, points[i].y);
      hole.lineTo(points[0].x, points[0].y);
      shape.holes.push(hole);
    }
  });

  return shape;
}

/** Curve subdivision ExtrudeGeometry uses by default; our shapes are polylines anyway. */
const CURVE_SEGMENTS = 12;

/**
 * Whether `ExtrudeGeometry` will be able to cap this shape.
 *
 * Earcut silently drops ears it cannot resolve, so a degenerate interior ring yields
 * fewer cap faces than the contour needs — the walls are built regardless, and the
 * result is a prism with an open roof and floor. Two of the 150 real buildings in the
 * test fixture are exactly this case, and it is invisible until you try to print it.
 *
 * Ear clipping bridges each hole to the outer contour, duplicating two vertices per
 * hole, so a complete triangulation has `contour + holeVertices + 2*holes - 2` faces.
 * Fewer means ears were dropped.
 */
function capTriangulationIsComplete(shape: THREE.Shape): boolean {
  const pts = shape.extractPoints(CURVE_SEGMENTS);
  const faces = THREE.ShapeUtils.triangulateShape(pts.shape, pts.holes);
  const holeVertices = pts.holes.reduce((n, hole) => n + hole.length, 0);
  const expected = pts.shape.length + holeVertices + 2 * pts.holes.length - 2;
  return faces.length >= expected;
}

/** The polygons of a feature, normalised so Polygon and MultiPolygon look the same. */
function polygonsOf(feature: BuildingFeature): number[][][][] {
  return feature.geometry.type === 'MultiPolygon'
    ? (feature.geometry.coordinates as unknown as number[][][][])
    : [feature.geometry.coordinates as unknown as number[][][]];
}

/**
 * Ground elevation under a building, sampled from raw Terrain-RGB at its centroid.
 *
 * Note this reads the *unfiltered* terrain, matching the previous behaviour — the
 * artifact filter deliberately does not move buildings.
 */
export function buildingBaseElevation(
  feature: BuildingFeature,
  ctx: BuildingGeometryContext
): number {
  const { terrainImageData, terrainWidth, terrainHeight, bbox } = ctx;
  if (!terrainImageData) return 0;

  // Outer ring of the first polygon. The previous inline version indexed
  // `coordinates[0]` directly, which for a MultiPolygon yields a ring *array* and
  // produced NaN — buildings clipped into MultiPolygons silently vanished.
  const ring = polygonsOf(feature)[0]?.[0];
  if (!ring || ring.length === 0) return 0;

  let sumLon = 0;
  let sumLat = 0;
  for (const [lon, lat] of ring) {
    sumLon += lon;
    sumLat += lat;
  }
  const centerLon = sumLon / ring.length;
  const centerLat = sumLat / ring.length;

  const u = (centerLon - bbox.minLon) / (bbox.maxLon - bbox.minLon);
  const v = (centerLat - bbox.minLat) / (bbox.maxLat - bbox.minLat);

  const x = Math.floor(u * (terrainWidth - 1));
  const y = Math.floor((1 - v) * (terrainHeight - 1));

  if (x < 0 || x >= terrainWidth || y < 0 || y >= terrainHeight) return 0;

  const idx = (y * terrainWidth + x) * 4;
  const r = terrainImageData.data[idx];
  const g = terrainImageData.data[idx + 1];
  const b = terrainImageData.data[idx + 2];
  return -10000 + (r * 256 * 256 + g * 256 + b) * 0.1;
}

/** Horizontal metres → world units, using the same approximation as before. */
function horizontalScaleFactor(ctx: BuildingGeometryContext): number {
  const avgLat = (ctx.bbox.minLat + ctx.bbox.maxLat) / 2;
  const lonDiff = ctx.bbox.maxLon - ctx.bbox.minLon;
  const metersPerDegreeLon = 111320 * Math.cos((avgLat * Math.PI) / 180);
  return ctx.planeWidth / (lonDiff * metersPerDegreeLon);
}

/**
 * Geometries for one feature, with the mesh transform baked in.
 *
 * The per-building meshes carried `rotation={[-PI/2,0,0]}` and
 * `position={[0, baseElevation, 0]}`. Merged geometry has no per-building transform
 * left to carry those, so they are applied to the vertices here — world = T · R · v,
 * exactly the matrix Object3D would have composed.
 */
export function createBuildingGeometries(
  feature: BuildingFeature,
  ctx: BuildingGeometryContext,
  /** Called once per interior ring dropped because it could not be triangulated. */
  onDroppedHole?: () => void,
  /** Called once per polygon dropped because its footprint could not be capped. */
  onDroppedFootprint?: () => void
): THREE.BufferGeometry[] {
  const buildingHeight = feature.properties.render_height || feature.properties.height || 10;
  const scale = horizontalScaleFactor(ctx);

  const scaledHeight = ctx.useRealScale
    ? buildingHeight * scale // Decoupled from heightExaggeration
    : buildingHeight * 0.01; // Decoupled from heightExaggeration

  const baseElevation = buildingBaseElevation(feature, ctx);
  const scaledBaseElevation = ctx.useRealScale
    ? baseElevation * scale * ctx.heightExaggeration
    : baseElevation * 0.01 * ctx.heightExaggeration;

  const transform = new THREE.Matrix4()
    .makeRotationX(-Math.PI / 2)
    .premultiply(new THREE.Matrix4().makeTranslation(0, scaledBaseElevation, 0));

  const out: THREE.BufferGeometry[] = [];
  for (const polygonCoords of polygonsOf(feature)) {
    if (!polygonCoords?.[0]?.length) continue;

    let shape = polygonToShape(polygonCoords, ctx.bbox, ctx.planeWidth, ctx.planeHeight, true);

    // Checked for every polygon, not only those with interior rings. Wave 3 found a
    // Lower Manhattan building that bboxClip had shaved into a sliver against the
    // bounding box edge — no holes, but far too thin for earcut to cap, so it extruded
    // into an open shell. Invisible on screen; 8 boundary edges in the exported solid.
    if (!capTriangulationIsComplete(shape)) {
      if (shape.holes.length > 0) {
        // Keep the building's mass, lose a courtyard that was already unusable — the
        // alternative is a prism with no roof, which is not a solid.
        shape = polygonToShape(
          [polygonCoords[0]],
          ctx.bbox,
          ctx.planeWidth,
          ctx.planeHeight,
          true
        );
        onDroppedHole?.();
      }

      // Still uncappable with the holes gone: the footprint itself has no usable area.
      if (!capTriangulationIsComplete(shape)) {
        onDroppedFootprint?.();
        continue;
      }
    }

    const geometry = new THREE.ExtrudeGeometry(shape, {
      depth: scaledHeight,
      bevelEnabled: false,
    });

    // mergeGeometries requires an identical attribute set across inputs and returns
    // null on any mismatch. The material samples no texture, so uv is dead weight.
    geometry.deleteAttribute('uv');
    geometry.applyMatrix4(transform);
    out.push(geometry);
  }

  return out;
}

export interface MergedBuildings {
  /** Merged geometry chunks, ready to render with a single shared material. */
  chunks: THREE.BufferGeometry[];
  /** How many per-building geometries went in — used by the disposal tests. */
  sourceCount: number;
  triangleCount: number;
  /** Interior rings dropped because they could not be triangulated (see above). */
  droppedHoles: number;
  /** Polygons dropped because their footprint could not be capped at all (see above). */
  droppedFootprints: number;
}

/**
 * Build and merge every feature into a handful of chunks.
 *
 * Intermediate per-building geometries exist only as merge inputs and are disposed
 * here; the caller owns only the returned chunks.
 */
export function buildMergedBuildings(
  features: BuildingFeature[],
  ctx: BuildingGeometryContext,
  maxVerticesPerChunk: number = DEFAULT_MAX_VERTICES_PER_CHUNK
): MergedBuildings {
  const chunks: THREE.BufferGeometry[] = [];
  let batch: THREE.BufferGeometry[] = [];
  let batchVertices = 0;
  let sourceCount = 0;
  let triangleCount = 0;
  let droppedHoles = 0;
  let droppedFootprints = 0;

  const flush = () => {
    if (batch.length === 0) return;
    const merged = mergeGeometries(batch, false);
    for (const g of batch) g.dispose();
    batch = [];
    batchVertices = 0;
    if (merged) {
      merged.computeBoundingSphere();
      chunks.push(merged);
    } else {
      // mergeGeometries returns null rather than throwing on an attribute mismatch.
      console.error('Building geometry merge failed — dropping one chunk of buildings');
    }
  };

  for (const feature of features) {
    const geometries = createBuildingGeometries(
      feature,
      ctx,
      () => droppedHoles++,
      () => droppedFootprints++
    );
    for (const geometry of geometries) {
      const vertices = geometry.attributes.position.count;
      if (batchVertices > 0 && batchVertices + vertices > maxVerticesPerChunk) flush();
      batch.push(geometry);
      batchVertices += vertices;
      sourceCount++;
      triangleCount += vertices / 3;
    }
  }
  flush();

  if (droppedHoles > 0) {
    console.warn(
      `Buildings: dropped ${droppedHoles} interior ring(s) that could not be ` +
        'triangulated — those buildings render and print as solid blocks'
    );
  }

  if (droppedFootprints > 0) {
    console.warn(
      `Buildings: dropped ${droppedFootprints} footprint(s) that could not be capped — ` +
        'shaved flat against the bounding box edge, so they had no volume to render or print'
    );
  }

  return { chunks, sourceCount, triangleCount, droppedHoles, droppedFootprints };
}

/** Dispose a set of chunks. Safe to call twice. */
export function disposeBuildingChunks(chunks: THREE.BufferGeometry[] | null | undefined): void {
  if (!chunks) return;
  for (const chunk of chunks) chunk.dispose();
}
