import * as THREE from 'three';

/**
 * Turn the rendered terrain into a closed, watertight solid that a slicer will accept.
 *
 * The terrain on screen is a displaced `PlaneGeometry` — an open sheet with a boundary.
 * A slicer has nothing to fill, so the existing STL export is not printable regardless
 * of what else is in it. This module adds the two pieces that close it:
 *
 *   terrain surface  (as rendered)
 *   + skirt walls    (boundary loop dropped to a base plane)
 *   + base cap       (fan from a centre vertex, closing that plane)
 *
 * and scales the result to real millimetres.
 *
 * Buildings are appended as-is: they are already closed prisms in world space (their
 * mesh transform is baked in — see lib/buildingGeometry.ts), so a slicer unions them
 * with the ground at slice time. No boolean CSG is needed or wanted.
 */

/** The transform the terrain mesh carries in the scene: rotation of -90° about X. */
export const TERRAIN_MESH_MATRIX = new THREE.Matrix4().makeRotationX(-Math.PI / 2);

export interface PrintableSolidOptions {
  /** The displaced terrain geometry, exactly as rendered (local space). */
  terrain: THREE.BufferGeometry;
  /** Already-merged building chunks in world space. Omitted for 3D Map mode. */
  buildings?: THREE.BufferGeometry[];
  /** Target size of the model's long horizontal edge, in millimetres. */
  modelWidthMm: number;
  /** Solid base below the lowest terrain point, in millimetres. */
  baseThicknessMm: number;
}

export interface PrintableSolid {
  geometry: THREE.BufferGeometry;
  triangleCount: number;
  /** Bounding box size in millimetres. */
  sizeMm: { x: number; y: number; z: number };
  /** Base thickness actually applied, in millimetres. */
  baseThicknessMm: number;
}

export interface ManifoldReport {
  /** Edges used by exactly one triangle — an open surface has many, a solid has none. */
  boundaryEdges: number;
  /** Edges used by three or more triangles. */
  nonManifoldEdges: number;
  /**
   * Directed edges traversed the same way twice. Zero means the surface is
   * consistently oriented; a closed mesh can still be inside-out or patchwork without
   * this check.
   */
  inconsistentEdges: number;
  triangleCount: number;
  /** Signed volume via the divergence theorem. Positive means outward-facing winding. */
  signedVolume: number;
}

/**
 * Report the properties a slicer depends on, **for a single closed volume**.
 *
 * Important: this is a per-volume tool, not a whole-model one. A printable model is a
 * *set* of closed volumes — the ground solid plus one prism per building — and adjacent
 * buildings legitimately share coincident faces. Run over such a union, the welded edge
 * map sees those shared faces as `nonManifoldEdges`/`inconsistentEdges` even though
 * every individual volume is perfectly closed and every slicer unions them happily.
 *
 * `boundaryEdges` and `signedVolume` stay meaningful on a union — an open surface
 * anywhere still shows up as a boundary edge. The other two only mean something when
 * applied to one volume at a time.
 */
export function analyzeManifold(geometry: THREE.BufferGeometry): ManifoldReport {
  const pos = geometry.attributes.position.array as ArrayLike<number>;
  const index = geometry.getIndex();
  const vertexCount = geometry.attributes.position.count;
  const triangleCount = (index ? index.count : vertexCount) / 3;

  // Weld by position: distinct vertices at the same point are the same corner as far as
  // watertightness goes, and appended geometry is full of such seams.
  const idOf = new Map<string, number>();
  const vertexId = new Int32Array(vertexCount);
  for (let v = 0; v < vertexCount; v++) {
    const k = `${pos[v * 3].toFixed(4)},${pos[v * 3 + 1].toFixed(4)},${pos[v * 3 + 2].toFixed(4)}`;
    let id = idOf.get(k);
    if (id === undefined) {
      id = idOf.size;
      idOf.set(k, id);
    }
    vertexId[v] = id;
  }

  const at = (t: number, corner: number) => (index ? index.getX(t * 3 + corner) : t * 3 + corner);

  const undirected = new Map<string, number>();
  const directed = new Set<string>();
  let inconsistentEdges = 0;
  let signedVolume = 0;

  for (let t = 0; t < triangleCount; t++) {
    const a = at(t, 0);
    const b = at(t, 1);
    const c = at(t, 2);

    for (const [p, q] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      const pi = vertexId[p];
      const qi = vertexId[q];
      if (pi === qi) continue; // degenerate edge
      const key = pi < qi ? `${pi}_${qi}` : `${qi}_${pi}`;
      undirected.set(key, (undirected.get(key) ?? 0) + 1);
      const dir = `${pi}>${qi}`;
      if (directed.has(dir)) inconsistentEdges++;
      else directed.add(dir);
    }

    const ax = pos[a * 3];
    const ay = pos[a * 3 + 1];
    const az = pos[a * 3 + 2];
    const bx = pos[b * 3];
    const by = pos[b * 3 + 1];
    const bz = pos[b * 3 + 2];
    const cx = pos[c * 3];
    const cy = pos[c * 3 + 1];
    const cz = pos[c * 3 + 2];
    signedVolume +=
      (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }

  let boundaryEdges = 0;
  let nonManifoldEdges = 0;
  undirected.forEach((n) => {
    if (n === 1) boundaryEdges++;
    else if (n > 2) nonManifoldEdges++;
  });

  return { boundaryEdges, nonManifoldEdges, inconsistentEdges, triangleCount, signedVolume };
}

/**
 * The open boundary of a surface, as a directed loop, taken from the mesh's own winding.
 *
 * Deriving this topologically rather than from grid coordinates is what keeps the skirt
 * oriented with the terrain: a boundary edge appears exactly once as a directed edge
 * `a → b`, so the wall closing it must traverse `b → a`. Hand-deriving a ring order from
 * the grid instead produced a closed but **inside-out** mesh — 22 duplicate directed
 * edges — which the watertightness check alone would not have caught.
 *
 * It also means the builder needs no knowledge of the grid, so a resampled or otherwise
 * re-tessellated surface (Wave 4) works unchanged.
 */
export function boundaryLoops(geometry: THREE.BufferGeometry): number[][] {
  const index = geometry.getIndex();
  if (!index) throw new Error('printableSolid: expected an indexed terrain surface');

  const vertexCount = geometry.attributes.position.count;
  const key = (a: number, b: number) => a * vertexCount + b;

  const directed = new Set<number>();
  for (let t = 0; t < index.count / 3; t++) {
    const a = index.getX(t * 3);
    const b = index.getX(t * 3 + 1);
    const c = index.getX(t * 3 + 2);
    directed.add(key(a, b));
    directed.add(key(b, c));
    directed.add(key(c, a));
  }

  // A boundary edge is a directed edge whose reverse does not exist.
  const next = new Map<number, number>();
  directed.forEach((k) => {
    const a = Math.floor(k / vertexCount);
    const b = k % vertexCount;
    if (!directed.has(key(b, a))) next.set(a, b);
  });

  const loops: number[][] = [];
  const visited = new Set<number>();
  next.forEach((_unused, start) => {
    if (visited.has(start)) return;
    const loop: number[] = [];
    let v: number | undefined = start;
    while (v !== undefined && !visited.has(v)) {
      visited.add(v);
      loop.push(v);
      v = next.get(v);
    }
    if (loop.length >= 3) loops.push(loop);
  });

  return loops;
}

/**
 * Build the closed solid.
 *
 * The skirt hangs from the terrain's own boundary vertices rather than from a rectangle
 * at the bbox edges: displacement moves those vertices vertically, so anything else
 * would leave a gap at the seam.
 */
export function buildPrintableSolid(options: PrintableSolidOptions): PrintableSolid {
  // Bake the mesh transform so the terrain shares the buildings' world space.
  const terrain = options.terrain.clone().applyMatrix4(TERRAIN_MESH_MATRIX);
  const terrainPos = terrain.attributes.position.array as ArrayLike<number>;
  const terrainIndex = terrain.getIndex();
  if (!terrainIndex) throw new Error('printableSolid: expected an indexed terrain grid');

  const loops = boundaryLoops(terrain);
  if (loops.length !== 1) {
    throw new Error(
      `printableSolid: expected exactly one open boundary, found ${loops.length} — ` +
        'the terrain surface is not a simple sheet'
    );
  }
  const ring = loops[0];
  const ringLength = ring.length;

  // Millimetre scale is derived first so the base thickness is a real thickness.
  terrain.computeBoundingBox();
  const bb = terrain.boundingBox!;
  const worldWidth = Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z);
  const scale = options.modelWidthMm / worldWidth;
  const baseY = bb.min.y - options.baseThicknessMm / scale;

  const positions: number[] = [];
  const indices: number[] = [];
  const pushVertex = (x: number, y: number, z: number) => {
    positions.push(x, y, z);
    return positions.length / 3 - 1;
  };

  // 1. Terrain surface, triangles unchanged.
  for (let v = 0; v < terrain.attributes.position.count; v++) {
    pushVertex(terrainPos[v * 3], terrainPos[v * 3 + 1], terrainPos[v * 3 + 2]);
  }
  for (let i = 0; i < terrainIndex.count; i++) indices.push(terrainIndex.getX(i));

  // 2. Skirt. The terrain owns boundary edge a → b, so the wall traverses b → a.
  const bottom = ring.map((v) => pushVertex(terrainPos[v * 3], baseY, terrainPos[v * 3 + 2]));
  for (let i = 0; i < ringLength; i++) {
    const j = (i + 1) % ringLength;
    indices.push(ring[j], ring[i], bottom[i]);
    indices.push(ring[j], bottom[i], bottom[j]);
  }

  // 3. Base cap: fan from a centre vertex, each bottom edge traversed opposite to the
  //    skirt. A corner fan would emit a zero-area triangle for every ring vertex
  //    collinear with the apex; a centre vertex cannot.
  const centre = pushVertex((bb.min.x + bb.max.x) / 2, baseY, (bb.min.z + bb.max.z) / 2);
  for (let i = 0; i < ringLength; i++) {
    const j = (i + 1) % ringLength;
    indices.push(centre, bottom[j], bottom[i]);
  }

  // 4. Buildings — already world-space closed prisms.
  for (const chunk of options.buildings ?? []) {
    const chunkPos = chunk.attributes.position.array as ArrayLike<number>;
    const chunkIndex = chunk.getIndex();
    const offset = positions.length / 3;
    for (let v = 0; v < chunk.attributes.position.count; v++) {
      pushVertex(chunkPos[v * 3], chunkPos[v * 3 + 1], chunkPos[v * 3 + 2]);
    }
    if (chunkIndex) {
      for (let i = 0; i < chunkIndex.count; i++) indices.push(offset + chunkIndex.getX(i));
    } else {
      for (let v = 0; v < chunk.attributes.position.count; v++) indices.push(offset + v);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.scale(scale, scale, scale);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  terrain.dispose();

  const size = geometry.boundingBox!.getSize(new THREE.Vector3());
  return {
    geometry,
    triangleCount: indices.length / 3,
    sizeMm: { x: size.x, y: size.y, z: size.z },
    baseThicknessMm: options.baseThicknessMm,
  };
}
