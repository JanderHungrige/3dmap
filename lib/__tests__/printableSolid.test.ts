import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  buildPrintableSolid,
  analyzeManifold,
  boundaryLoops,
  TERRAIN_MESH_MATRIX,
} from '@/lib/printableSolid';
import { buildMergedBuildings, type BuildingFeature } from '@/lib/buildingGeometry';
import fixture from './fixtures/buildings-manhattan-150.json';

/**
 * The whole point of this module is a property a slicer depends on, so it is asserted
 * numerically rather than eyeballed: every undirected edge shared by exactly two
 * triangles, every directed edge used once, and a positive signed volume.
 *
 * That last one matters — the first implementation was watertight *and inside-out*.
 * Boundary-edge counting alone would have passed it.
 */

function displacedGrid(w: number, h: number, segX: number, segY: number, amp = 0.6) {
  const g = new THREE.PlaneGeometry(w, h, segX, segY);
  const p = g.attributes.position.array as Float32Array;
  for (let i = 0; i < p.length / 3; i++) {
    p[i * 3 + 2] = Math.sin(p[i * 3] * 0.7) * amp + Math.cos(p[i * 3 + 1] * 0.5) * amp;
  }
  g.attributes.position.needsUpdate = true;
  return g;
}

const BBOX = { minLon: -74.012, minLat: 40.7, maxLon: -73.98, maxLat: 40.73 };
function buildingChunks() {
  return buildMergedBuildings(fixture.features as unknown as BuildingFeature[], {
    bbox: BBOX,
    planeWidth: 10,
    planeHeight: 9.375,
    useRealScale: false,
    heightExaggeration: 1,
    terrainImageData: null,
    terrainWidth: 0,
    terrainHeight: 0,
  }).chunks;
}

describe('watertightness', () => {
  const sizes: Array<[number, number]> = [
    [2, 2],
    [3, 5],
    [8, 8],
    [16, 12],
    [64, 64],
  ];

  for (const [segX, segY] of sizes) {
    it(`produces a closed, outward-facing solid at ${segX}x${segY}`, () => {
      const solid = buildPrintableSolid({
        terrain: displacedGrid(10, 8, segX, segY),
        modelWidthMm: 150,
        baseThicknessMm: 3,
      });
      const r = analyzeManifold(solid.geometry);
      expect(r.boundaryEdges, 'boundary edges').toBe(0);
      expect(r.nonManifoldEdges, 'non-manifold edges').toBe(0);
      expect(r.inconsistentEdges, 'inconsistently wound edges').toBe(0);
      expect(r.signedVolume, 'signed volume (negative = inside-out)').toBeGreaterThan(0);
    });
  }

  it('stays closed for perfectly flat terrain', () => {
    const solid = buildPrintableSolid({
      terrain: displacedGrid(10, 8, 12, 9, 0),
      modelWidthMm: 150,
      baseThicknessMm: 3,
    });
    const r = analyzeManifold(solid.geometry);
    expect(r.boundaryEdges).toBe(0);
    expect(r.inconsistentEdges).toBe(0);
    expect(r.signedVolume).toBeGreaterThan(0);
  });

  it('does not throw on the smallest possible grid', () => {
    expect(() =>
      buildPrintableSolid({
        terrain: displacedGrid(10, 8, 1, 1),
        modelWidthMm: 150,
        baseThicknessMm: 3,
      })
    ).not.toThrow();
  });
});

describe('the input surface is genuinely open', () => {
  it('a bare displaced grid has boundary edges before we close it', () => {
    const g = displacedGrid(10, 8, 8, 8);
    const r = analyzeManifold(g);
    // 8x8 grid -> 32 border edges. This is the baseline the wave records.
    expect(r.boundaryEdges).toBe(32);
  });

  it('finds exactly one boundary loop, of the expected length', () => {
    const g = displacedGrid(10, 8, 6, 4).applyMatrix4(TERRAIN_MESH_MATRIX);
    const loops = boundaryLoops(g);
    expect(loops).toHaveLength(1);
    expect(loops[0]).toHaveLength(2 * 6 + 2 * 4); // perimeter vertices
  });

  it('refuses a surface that is not a simple sheet', () => {
    const a = displacedGrid(10, 8, 4, 4);
    const b = displacedGrid(10, 8, 4, 4).translate(50, 0, 0);
    const merged = new THREE.BufferGeometry();
    const posA = a.attributes.position.array as Float32Array;
    const posB = b.attributes.position.array as Float32Array;
    const pos = new Float32Array(posA.length + posB.length);
    pos.set(posA);
    pos.set(posB, posA.length);
    const idxA = Array.from({ length: a.getIndex()!.count }, (_, i) => a.getIndex()!.getX(i));
    const shift = posA.length / 3;
    const idxB = Array.from({ length: b.getIndex()!.count }, (_, i) => b.getIndex()!.getX(i) + shift);
    merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    merged.setIndex([...idxA, ...idxB]);

    expect(() =>
      buildPrintableSolid({ terrain: merged, modelWidthMm: 150, baseThicknessMm: 3 })
    ).toThrow(/one open boundary/);
  });
});

describe('dimensions in millimetres', () => {
  it('scales the long horizontal edge to the requested width', () => {
    for (const mm of [50, 150, 220]) {
      const solid = buildPrintableSolid({
        terrain: displacedGrid(10, 8, 10, 8),
        modelWidthMm: mm,
        baseThicknessMm: 3,
      });
      expect(Math.max(solid.sizeMm.x, solid.sizeMm.z)).toBeCloseTo(mm, 2);
    }
  });

  it('keeps the terrain aspect ratio', () => {
    const solid = buildPrintableSolid({
      terrain: displacedGrid(10, 8, 10, 8),
      modelWidthMm: 150,
      baseThicknessMm: 3,
    });
    expect(solid.sizeMm.z / solid.sizeMm.x).toBeCloseTo(8 / 10, 3);
  });

  it('adds the requested base thickness below the lowest terrain point', () => {
    const terrain = displacedGrid(10, 8, 10, 8);
    const reference = terrain.clone().applyMatrix4(TERRAIN_MESH_MATRIX);
    reference.computeBoundingBox();
    const worldWidth = Math.max(
      reference.boundingBox!.max.x - reference.boundingBox!.min.x,
      reference.boundingBox!.max.z - reference.boundingBox!.min.z
    );

    for (const base of [1, 3, 10]) {
      const solid = buildPrintableSolid({
        terrain,
        modelWidthMm: 150,
        baseThicknessMm: base,
      });
      const scale = 150 / worldWidth;
      const terrainHeightMm =
        (reference.boundingBox!.max.y - reference.boundingBox!.min.y) * scale;
      // Total vertical extent = terrain relief + the base we added.
      expect(solid.sizeMm.y).toBeCloseTo(terrainHeightMm + base, 2);
      expect(solid.baseThicknessMm).toBe(base);
      expect(base).toBeGreaterThan(0);
    }
  });
});

describe('terrain surface is preserved', () => {
  it('reproduces the input triangles exactly, under the known transform', () => {
    const terrain = displacedGrid(10, 8, 12, 9);
    const solid = buildPrintableSolid({ terrain, modelWidthMm: 150, baseThicknessMm: 3 });

    const expected = terrain.clone().applyMatrix4(TERRAIN_MESH_MATRIX);
    expected.computeBoundingBox();
    const worldWidth = Math.max(
      expected.boundingBox!.max.x - expected.boundingBox!.min.x,
      expected.boundingBox!.max.z - expected.boundingBox!.min.z
    );
    expected.scale(150 / worldWidth, 150 / worldWidth, 150 / worldWidth);

    const got = solid.geometry.attributes.position.array as Float32Array;
    const want = expected.attributes.position.array as Float32Array;
    // The terrain vertices come first and are untouched.
    for (let i = 0; i < want.length; i++) {
      expect(got[i]).toBeCloseTo(want[i], 4);
    }

    // ...and its index block is copied verbatim.
    const solidIndex = solid.geometry.getIndex()!;
    const terrainIndex = terrain.getIndex()!;
    for (let i = 0; i < terrainIndex.count; i++) {
      expect(solidIndex.getX(i)).toBe(terrainIndex.getX(i));
    }
  });
});

describe('buildings', () => {
  it('appends every building triangle', () => {
    const terrain = displacedGrid(10, 9.375, 16, 16);
    const without = buildPrintableSolid({ terrain, modelWidthMm: 150, baseThicknessMm: 3 });
    const chunks = buildingChunks();
    const buildingTriangles = chunks.reduce((n, c) => n + c.attributes.position.count / 3, 0);

    const with_ = buildPrintableSolid({
      terrain,
      buildings: chunks,
      modelWidthMm: 150,
      baseThicknessMm: 3,
    });

    expect(with_.triangleCount).toBe(without.triangleCount + buildingTriangles);
  });

  it('leaves no open surface anywhere once buildings are added', () => {
    const terrain = displacedGrid(10, 9.375, 16, 16);
    const solid = buildPrintableSolid({
      terrain,
      buildings: buildingChunks(),
      modelWidthMm: 150,
      baseThicknessMm: 3,
    });
    const r = analyzeManifold(solid.geometry);
    // These two survive unioning: an open surface anywhere still shows as a boundary
    // edge, and the total volume of a set of solids is still positive.
    expect(r.boundaryEdges).toBe(0);
    expect(r.signedVolume).toBeGreaterThan(0);
  });

  it('keeps the ground solid strictly manifold regardless of buildings', () => {
    const terrain = displacedGrid(10, 9.375, 16, 16);
    const ground = analyzeManifold(
      buildPrintableSolid({ terrain, modelWidthMm: 150, baseThicknessMm: 3 }).geometry
    );
    expect(ground.boundaryEdges).toBe(0);
    expect(ground.nonManifoldEdges).toBe(0);
    expect(ground.inconsistentEdges).toBe(0);
  });

  it('touching buildings share faces — not a defect, and worth pinning down', () => {
    // Adjacent buildings genuinely abut, so the welded edge map sees shared faces.
    // Every individual prism is still closed (asserted in buildingGeometry.test.ts) and
    // slicers union overlapping solids. This test exists so the distinction stays
    // deliberate rather than being "fixed" by someone reading a scary number.
    const terrain = displacedGrid(10, 9.375, 16, 16);
    const solid = buildPrintableSolid({
      terrain,
      buildings: buildingChunks(),
      modelWidthMm: 150,
      baseThicknessMm: 3,
    });
    const r = analyzeManifold(solid.geometry);
    expect(r.nonManifoldEdges).toBeGreaterThan(0);
    expect(r.boundaryEdges).toBe(0);
  });

  it('is a no-op when the buildings list is empty', () => {
    const terrain = displacedGrid(10, 8, 8, 8);
    const a = buildPrintableSolid({ terrain, modelWidthMm: 150, baseThicknessMm: 3 });
    const b = buildPrintableSolid({
      terrain,
      buildings: [],
      modelWidthMm: 150,
      baseThicknessMm: 3,
    });
    expect(b.triangleCount).toBe(a.triangleCount);
  });
});
