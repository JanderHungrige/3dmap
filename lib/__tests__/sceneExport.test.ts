/**
 * Wave 3 success criteria, asserted against the bytes the exporter actually wrote.
 *
 * Everything here parses the produced STL back with `STLLoader` before checking it, which
 * is the point: it covers serialisation, winding, and any normal re-derivation
 * `STLExporter` performs — none of which the Wave 2 tests on the in-memory geometry could
 * see.
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { analyzeManifold } from '../printableSolid';
import {
  collectPrintableGeometry,
  buildPrintableExportMesh,
  serializePrintableSTL,
  serializePrintableOBJ,
  DEFAULT_MODEL_WIDTH_MM,
  DEFAULT_BASE_THICKNESS_MM,
} from '../sceneExport';

const SETTINGS = {
  modelWidthMm: DEFAULT_MODEL_WIDTH_MM,
  baseThicknessMm: DEFAULT_BASE_THICKNESS_MM,
};

/** A displaced plane carrying the exact transform both map components set. */
function makeTerrainMesh(segments = 16): THREE.Mesh {
  const geometry = new THREE.PlaneGeometry(10, 8, segments, segments);
  const pos = geometry.attributes.position.array as Float32Array;
  for (let i = 0; i < pos.length / 3; i++) {
    pos[i * 3 + 2] = 0.4 * Math.sin(pos[i * 3]) * Math.cos(pos[i * 3 + 1]);
  }
  geometry.attributes.position.needsUpdate = true;

  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
  mesh.rotation.set(-Math.PI / 2, 0, 0);
  mesh.userData.isTerrain = true;
  return mesh;
}

/**
 * Closed prisms baked into world space, as `useMergedBuildings` produces them.
 * Floated clear of the terrain so the union has no coincident faces — this suite is
 * about the wiring, not about how a slicer unions touching solids.
 */
function makeBuildingsGroup(count = 3): THREE.Group {
  const group = new THREE.Group();
  group.userData.isBuildings = true;
  for (let i = 0; i < count; i++) {
    const box = new THREE.BoxGeometry(0.6, 1.2, 0.6).translate(i * 2 - 2, 3, 0);
    group.add(new THREE.Mesh(box, new THREE.MeshBasicMaterial()));
  }
  return group;
}

/** Terrain nested one level down, so a `scene.children` lookup would miss it. */
function makeScene(options: { buildings?: boolean; terrain?: boolean } = {}): THREE.Scene {
  const scene = new THREE.Scene();
  if (options.terrain !== false) {
    const wrapper = new THREE.Group();
    wrapper.add(makeTerrainMesh());
    scene.add(wrapper);
  }
  if (options.buildings) scene.add(makeBuildingsGroup());
  return scene;
}

function parseWrittenSTL(bytes: ArrayBuffer): THREE.BufferGeometry {
  return new STLLoader().parse(bytes);
}

function triangleCountOf(geometry: THREE.BufferGeometry): number {
  const index = geometry.getIndex();
  return (index ? index.count : geometry.attributes.position.count) / 3;
}

describe('collectPrintableGeometry', () => {
  it('finds the terrain through the scene graph, not just direct children', () => {
    const result = collectPrintableGeometry(makeScene());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.terrain.attributes.position.count).toBe(17 * 17);
    expect(result.buildings).toHaveLength(0);
  });

  it('collects every chunk of the isBuildings group when the scene is a cityscape', () => {
    const result = collectPrintableGeometry(makeScene({ buildings: true }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.buildings).toHaveLength(3);
    expect(result.buildings.every((g) => g.attributes.position.count > 0)).toBe(true);
  });

  it('reports a reason instead of exporting an unrelated mesh when no terrain exists', () => {
    const scene = makeScene({ terrain: false });
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial()));

    const result = collectPrintableGeometry(scene);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toMatch(/terrain/i);
  });

  it('bakes a non-identity building transform without needing a rendered frame', () => {
    // frameloop="demand": matrixWorld is stale until something renders. The collector
    // must refresh it itself, so an export from an idle canvas is still correct.
    const scene = makeScene({ buildings: true });
    const group = scene.children.find((c) => c.userData.isBuildings)!;
    group.position.set(100, 0, 0);

    const result = collectPrintableGeometry(scene);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const moved = result.buildings[0].clone();
    moved.computeBoundingBox();
    // Chunk 0 is centred at x = -2 before the group moves.
    expect(moved.boundingBox!.getCenter(new THREE.Vector3()).x).toBeCloseTo(98, 4);
  });
});

describe('written STL', () => {
  it('is a watertight solid — 3D Map mode', () => {
    const built = buildPrintableExportMesh(makeScene(), SETTINGS);
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const report = analyzeManifold(parseWrittenSTL(serializePrintableSTL(built.mesh)));
    expect(report.boundaryEdges).toBe(0);
    expect(report.nonManifoldEdges).toBe(0);
    expect(report.inconsistentEdges).toBe(0);
    expect(report.signedVolume).toBeGreaterThan(0);
  });

  it('is a watertight solid — Cityscape mode', () => {
    const built = buildPrintableExportMesh(makeScene({ buildings: true }), SETTINGS);
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const report = analyzeManifold(parseWrittenSTL(serializePrintableSTL(built.mesh)));
    expect(report.boundaryEdges).toBe(0);
    expect(report.signedVolume).toBeGreaterThan(0);
  });

  it('contains the building triangles in Cityscape mode and omits them in 3D Map mode', () => {
    const mapBuilt = buildPrintableExportMesh(makeScene(), SETTINGS);
    const cityBuilt = buildPrintableExportMesh(makeScene({ buildings: true }), SETTINGS);
    expect(mapBuilt.ok && cityBuilt.ok).toBe(true);
    if (!mapBuilt.ok || !cityBuilt.ok) return;

    const mapTriangles = triangleCountOf(parseWrittenSTL(serializePrintableSTL(mapBuilt.mesh)));
    const cityTriangles = triangleCountOf(parseWrittenSTL(serializePrintableSTL(cityBuilt.mesh)));

    // Three boxes, 12 triangles each — the rendered chunks' exact triangle count.
    expect(cityTriangles - mapTriangles).toBe(36);
    expect(mapTriangles).toBe(mapBuilt.solid.triangleCount);
  });

  it('measures the model size control on its long horizontal edge, to 0.01 mm', () => {
    for (const modelWidthMm of [DEFAULT_MODEL_WIDTH_MM, 220]) {
      const built = buildPrintableExportMesh(makeScene(), { ...SETTINGS, modelWidthMm });
      expect(built.ok).toBe(true);
      if (!built.ok) return;

      const written = parseWrittenSTL(serializePrintableSTL(built.mesh));
      written.computeBoundingBox();
      const size = written.boundingBox!.getSize(new THREE.Vector3());
      expect(Math.max(size.x, size.z)).toBeCloseTo(modelWidthMm, 2);
    }
  });

  it('grows by exactly the base thickness the user asked for', () => {
    const thin = buildPrintableExportMesh(makeScene(), { ...SETTINGS, baseThicknessMm: 3 });
    const thick = buildPrintableExportMesh(makeScene(), { ...SETTINGS, baseThicknessMm: 8 });
    expect(thin.ok && thick.ok).toBe(true);
    if (!thin.ok || !thick.ok) return;

    const heightOf = (mesh: THREE.Mesh) => {
      const written = parseWrittenSTL(serializePrintableSTL(mesh));
      written.computeBoundingBox();
      return written.boundingBox!.getSize(new THREE.Vector3()).y;
    };

    expect(heightOf(thick.mesh) - heightOf(thin.mesh)).toBeCloseTo(5, 2);
  });

  it('exports from an idle canvas — no render is required first', () => {
    const scene = makeScene({ buildings: true });
    // Nothing has rendered, so no matrix has been updated. This must still work.
    const built = buildPrintableExportMesh(scene, SETTINGS);
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const report = analyzeManifold(parseWrittenSTL(serializePrintableSTL(built.mesh)));
    expect(report.boundaryEdges).toBe(0);
    expect(report.signedVolume).toBeGreaterThan(0);
  });
});

describe('written OBJ', () => {
  it('is the same solid as the STL, buildings included', () => {
    const built = buildPrintableExportMesh(makeScene({ buildings: true }), SETTINGS);
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const objFaces = serializePrintableOBJ(built.mesh)
      .split('\n')
      .filter((line) => line.startsWith('f ')).length;
    const stlTriangles = triangleCountOf(parseWrittenSTL(serializePrintableSTL(built.mesh)));

    expect(objFaces).toBe(stlTriangles);
    expect(objFaces).toBe(built.solid.triangleCount);
  });
});

describe('defaults', () => {
  it('ships the documented print defaults', () => {
    expect(DEFAULT_MODEL_WIDTH_MM).toBe(150);
    expect(DEFAULT_BASE_THICKNESS_MM).toBe(3);
  });

  it('never mutates the terrain geometry that is still on screen', () => {
    const scene = makeScene();
    const terrain = collectPrintableGeometry(scene);
    expect(terrain.ok).toBe(true);
    if (!terrain.ok) return;

    const before = Float32Array.from(terrain.terrain.attributes.position.array as Float32Array);
    buildPrintableExportMesh(scene, SETTINGS);
    expect(terrain.terrain.attributes.position.array).toEqual(before);
  });
});

describe('STLExporter round-trip assumptions', () => {
  it('preserves triangle order and winding, so the check needs no reorder tolerance', () => {
    const built = buildPrintableExportMesh(makeScene(), SETTINGS);
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const source = built.mesh.geometry;
    const index = source.getIndex()!;
    const sourcePos = source.attributes.position.array as ArrayLike<number>;
    const written = parseWrittenSTL(serializePrintableSTL(built.mesh));
    const writtenPos = written.attributes.position.array as ArrayLike<number>;

    // First triangle, vertex by vertex, in the order the index buffer declares it.
    for (let corner = 0; corner < 3; corner++) {
      const v = index.getX(corner);
      for (let axis = 0; axis < 3; axis++) {
        expect(writtenPos[corner * 3 + axis]).toBe(sourcePos[v * 3 + axis]);
      }
    }
  });
});
