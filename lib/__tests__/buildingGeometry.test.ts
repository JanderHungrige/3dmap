import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  buildMergedBuildings,
  createBuildingGeometries,
  buildingBaseElevation,
  polygonToShape,
  latLonTo3D,
  disposeBuildingChunks,
  type BuildingFeature,
  type BuildingGeometryContext,
} from '@/lib/buildingGeometry';
import { analyzeManifold } from '@/lib/printableSolid';
import { makeImageData } from './terrainFixtures';
import fixture from './fixtures/buildings-manhattan-150.json';

/**
 * Wave 2 promises the merged geometry renders the *same image* as the per-building
 * meshes it replaces. These tests hold that line: the merged vertex stream must be
 * the concatenation of the individual geometries, position for position.
 *
 * The fixture is 150 real buildings captured from the live
 * /api/fetch-mapbox-buildings response for Lower Manhattan.
 */

const features = fixture.features as unknown as BuildingFeature[];

const BBOX = { minLon: -74.012, minLat: 40.7, maxLon: -73.98, maxLat: 40.73 };
const PLANE_WIDTH = 10;
const PLANE_HEIGHT = 10 * ((BBOX.maxLat - BBOX.minLat) / (BBOX.maxLon - BBOX.minLon));

function ctx(overrides: Partial<BuildingGeometryContext> = {}): BuildingGeometryContext {
  return {
    bbox: BBOX,
    planeWidth: PLANE_WIDTH,
    planeHeight: PLANE_HEIGHT,
    useRealScale: false,
    heightExaggeration: 1,
    terrainImageData: null,
    terrainWidth: 0,
    terrainHeight: 0,
    ...overrides,
  };
}

/** The unmerged reference: every building's geometry, in order. */
function referenceVertices(c: BuildingGeometryContext): Float32Array {
  const parts: Float32Array[] = [];
  let total = 0;
  for (const f of features) {
    for (const g of createBuildingGeometries(f, c)) {
      const a = g.attributes.position.array as Float32Array;
      parts.push(a);
      total += a.length;
      g.dispose();
    }
  }
  const out = new Float32Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

describe('buildMergedBuildings — parity with the per-building path', () => {
  it('produces the identical vertex stream, merged', () => {
    const c = ctx();
    const expected = referenceVertices(c);
    const { chunks } = buildMergedBuildings(features, c);

    let offset = 0;
    for (const chunk of chunks) {
      const a = chunk.attributes.position.array as Float32Array;
      for (let i = 0; i < a.length; i++) {
        if (!Object.is(a[i], expected[offset + i])) {
          throw new Error(
            `vertex mismatch at ${offset + i}: got ${a[i]}, expected ${expected[offset + i]}`
          );
        }
      }
      offset += a.length;
    }
    expect(offset).toBe(expected.length);
    disposeBuildingChunks(chunks);
  });

  it('preserves the total triangle count', () => {
    const c = ctx();
    let refTriangles = 0;
    for (const f of features) {
      for (const g of createBuildingGeometries(f, c)) {
        refTriangles += g.attributes.position.count / 3;
        g.dispose();
      }
    }

    const { chunks, triangleCount } = buildMergedBuildings(features, c);
    const merged = chunks.reduce((n, ch) => n + ch.attributes.position.count / 3, 0);

    expect(merged).toBe(refTriangles);
    expect(triangleCount).toBe(refTriangles);
    disposeBuildingChunks(chunks);
  });

  it('collapses 150 buildings into very few chunks', () => {
    const { chunks, sourceCount } = buildMergedBuildings(features, ctx());
    expect(sourceCount).toBe(150);
    expect(chunks.length).toBeLessThanOrEqual(2);
    disposeBuildingChunks(chunks);
  });

  it('respects the chunk vertex budget', () => {
    const budget = 4096;
    const { chunks } = buildMergedBuildings(features, ctx(), budget);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      // A single building larger than the budget still gets its own chunk, so the
      // guarantee is "never exceeds budget unless one source geometry already does".
      expect(chunk.attributes.position.count).toBeLessThanOrEqual(budget * 2);
    }
    disposeBuildingChunks(chunks);
  });

  it('gives every chunk a bounding sphere so frustum culling works', () => {
    const { chunks } = buildMergedBuildings(features, ctx());
    for (const chunk of chunks) expect(chunk.boundingSphere).not.toBeNull();
    disposeBuildingChunks(chunks);
  });
});

describe('every building is a closed solid', () => {
  // Discovered while building the printable solid (doc 17): ExtrudeGeometry silently
  // drops cap ears it cannot resolve, so a degenerate interior ring yields a prism with
  // an open roof and floor. Invisible on screen, fatal for printing. Two of these 150
  // real buildings were exactly that.
  it('leaves no open prism in the whole fixture', () => {
    const c = ctx();
    const open: number[] = [];
    features.forEach((f, i) => {
      for (const g of createBuildingGeometries(f, c)) {
        const r = analyzeManifold(g);
        if (r.boundaryEdges > 0 || r.signedVolume <= 0) open.push(i);
        g.dispose();
      }
    });
    expect(open).toEqual([]);
  });

  it('reports the interior rings it had to drop', () => {
    const { droppedHoles, chunks } = buildMergedBuildings(features, ctx());
    expect(droppedHoles).toBe(2);
    disposeBuildingChunks(chunks);
  });

  // Found in Wave 3, on the STL the running app actually wrote: a Lower Manhattan
  // building straddling the bounding box edge came back from bboxClip as a straight
  // line. ExtrudeGeometry raised walls for it and capped nothing, leaving 8 boundary
  // edges in an otherwise watertight model. `capTriangulationIsComplete` never saw it —
  // that guard only runs on shapes with interior rings.
  const collapsedFootprint: number[][] = [
    [-74.0, 40.71],
    [-73.999, 40.71],
    [-73.998, 40.71],
    [-74.0, 40.71],
  ];

  it('drops a footprint clipped flat against the bounding box edge', () => {
    const feature = {
      type: 'Feature' as const,
      properties: { height: 40 },
      geometry: { type: 'Polygon' as const, coordinates: [collapsedFootprint] },
    };

    let dropped = 0;
    const geometries = createBuildingGeometries(feature, ctx(), undefined, () => dropped++);

    expect(dropped).toBe(1);
    expect(geometries).toHaveLength(0);
  });

  it('counts collapsed footprints alongside the real buildings', () => {
    const feature = {
      type: 'Feature' as const,
      properties: { height: 40 },
      geometry: { type: 'Polygon' as const, coordinates: [collapsedFootprint] },
    };
    const clean = buildMergedBuildings(features, ctx());
    const withCollapsed = buildMergedBuildings([...features, feature], ctx());

    expect(clean.droppedFootprints).toBe(0);
    expect(withCollapsed.droppedFootprints).toBe(1);
    // The bad footprint contributes nothing — not one triangle.
    expect(withCollapsed.triangleCount).toBe(clean.triangleCount);

    disposeBuildingChunks(clean.chunks);
    disposeBuildingChunks(withCollapsed.chunks);
  });
});

describe('geometry construction details', () => {
  const square: number[][] = [
    [-74.0, 40.71],
    [-73.999, 40.71],
    [-73.999, 40.711],
    [-74.0, 40.711],
    [-74.0, 40.71],
  ];

  it('handles a MultiPolygon as several geometries', () => {
    const shifted = square.map(([lon, lat]) => [lon + 0.002, lat]);
    const multi: BuildingFeature = {
      geometry: { type: 'MultiPolygon', coordinates: [[square], [shifted]] as never },
      properties: { height: 20 },
    };
    expect(createBuildingGeometries(multi, ctx())).toHaveLength(2);
  });

  it('cuts holes for interior rings', () => {
    const hole: number[][] = [
      [-73.9997, 40.7103],
      [-73.9995, 40.7103],
      [-73.9995, 40.7105],
      [-73.9997, 40.7105],
      [-73.9997, 40.7103],
    ];
    const solid: BuildingFeature = {
      geometry: { type: 'Polygon', coordinates: [square] as never },
      properties: { height: 20 },
    };
    const withHole: BuildingFeature = {
      geometry: { type: 'Polygon', coordinates: [square, hole] as never },
      properties: { height: 20 },
    };

    const a = createBuildingGeometries(solid, ctx())[0];
    const b = createBuildingGeometries(withHole, ctx())[0];
    // A hole adds side walls and changes the cap triangulation.
    expect(b.attributes.position.count).toBeGreaterThan(a.attributes.position.count);
    a.dispose();
    b.dispose();
  });

  it('skips degenerate and empty rings without throwing', () => {
    const empty: BuildingFeature = {
      geometry: { type: 'Polygon', coordinates: [[]] as never },
      properties: { height: 10 },
    };
    expect(createBuildingGeometries(empty, ctx())).toHaveLength(0);
    expect(() => buildMergedBuildings([empty, ...features.slice(0, 5)], ctx())).not.toThrow();
  });

  it('drops the uv attribute so merging cannot silently fail', () => {
    const solid: BuildingFeature = {
      geometry: { type: 'Polygon', coordinates: [square] as never },
      properties: { height: 20 },
    };
    const g = createBuildingGeometries(solid, ctx())[0];
    expect(g.getAttribute('uv')).toBeUndefined();
    g.dispose();
  });

  it('mirrors the shape Y axis to match the rotated mesh', () => {
    const [, z] = latLonTo3D(-74.0, 40.73, BBOX, PLANE_WIDTH, PLANE_HEIGHT);
    const shape = polygonToShape([square] as never, BBOX, PLANE_WIDTH, PLANE_HEIGHT, true);
    const plain = polygonToShape([square] as never, BBOX, PLANE_WIDTH, PLANE_HEIGHT, false);
    expect(z).toBeLessThan(0); // north is -Z
    expect(shape.getPoints()[0].y).toBeCloseTo(-plain.getPoints()[0].y, 10);
  });
});

describe('base elevation sampling', () => {
  const terrain = makeImageData(64, 64, () => 500);

  it('samples raw terrain height under the building centroid', () => {
    const feature: BuildingFeature = {
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-74.0, 40.71],
            [-73.999, 40.71],
            [-73.999, 40.711],
            [-74.0, 40.711],
          ],
        ] as never,
      },
      properties: { height: 20 },
    };
    const elevation = buildingBaseElevation(
      feature,
      ctx({ terrainImageData: terrain, terrainWidth: 64, terrainHeight: 64 })
    );
    expect(elevation).toBeCloseTo(500, 1);
  });

  it('returns a real number for a MultiPolygon (previously NaN)', () => {
    const feature: BuildingFeature = {
      geometry: {
        type: 'MultiPolygon',
        coordinates: [
          [
            [
              [-74.0, 40.71],
              [-73.999, 40.71],
              [-73.999, 40.711],
              [-74.0, 40.711],
            ],
          ],
        ] as never,
      },
      properties: { height: 20 },
    };
    const elevation = buildingBaseElevation(
      feature,
      ctx({ terrainImageData: terrain, terrainWidth: 64, terrainHeight: 64 })
    );
    expect(Number.isNaN(elevation)).toBe(false);
    expect(elevation).toBeCloseTo(500, 1);
  });

  it('returns 0 when there is no terrain yet', () => {
    const feature: BuildingFeature = {
      geometry: { type: 'Polygon', coordinates: [[[-74.0, 40.71]]] as never },
      properties: {},
    };
    expect(buildingBaseElevation(feature, ctx())).toBe(0);
  });

  it('bakes base elevation into the vertices rather than a mesh transform', () => {
    const feature = features[0];
    const flat = createBuildingGeometries(feature, ctx())[0];
    const raised = createBuildingGeometries(
      feature,
      ctx({ terrainImageData: terrain, terrainWidth: 64, terrainHeight: 64 })
    )[0];

    const a = flat.attributes.position.array as Float32Array;
    const b = raised.attributes.position.array as Float32Array;
    const deltaY = b[1] - a[1];
    expect(deltaY).toBeCloseTo(500 * 0.01, 5); // !useRealScale -> baseElevation * 0.01
    // X and Z untouched by the translation.
    expect(b[0]).toBeCloseTo(a[0], 10);
    expect(b[2]).toBeCloseTo(a[2], 10);
    flat.dispose();
    raised.dispose();
  });
});

describe('scale settings', () => {
  it('scales building height by heightExaggeration only through base elevation', () => {
    const terrain = makeImageData(32, 32, () => 300);
    const feature = features[0];
    const base = ctx({ terrainImageData: terrain, terrainWidth: 32, terrainHeight: 32 });

    const g1 = createBuildingGeometries(feature, base)[0];
    const g2 = createBuildingGeometries(feature, { ...base, heightExaggeration: 3 })[0];

    const extent = (g: THREE.BufferGeometry) => {
      g.computeBoundingBox();
      const bb = g.boundingBox!;
      return bb.max.y - bb.min.y;
    };
    // Building height itself is deliberately decoupled from heightExaggeration.
    expect(extent(g2)).toBeCloseTo(extent(g1), 6);
    g1.dispose();
    g2.dispose();
  });
});
