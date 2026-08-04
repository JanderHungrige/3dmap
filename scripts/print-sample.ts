/**
 * Write a printable STL from real terrain, and report whether it is actually printable.
 *
 * This is Wave 2's demo-state: the solid builder has no UI (Wave 3 wires it to the Save
 * button), so the demonstration is a file you can drop into a slicer and watch it be
 * accepted.
 *
 *   npm run print:sample                       # terrain only, 150 mm
 *   npm run print:sample -- --buildings        # terrain + the 150-building fixture
 *   npm run print:sample -- --mm 220 --base 5 --segments 128
 *   npm run print:sample -- --out /tmp/my.stl
 */
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';
import { buildPrintableSolid, analyzeManifold } from '../lib/printableSolid';
import { buildMergedBuildings, type BuildingFeature } from '../lib/buildingGeometry';
import { applyTerrainFilter } from '../lib/terrainFilters';
import { makeImageData } from '../lib/__tests__/terrainFixtures';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

const segments = Number(arg('segments', '64'));
const modelWidthMm = Number(arg('mm', '150'));
const baseThicknessMm = Number(arg('base', '3'));
const withBuildings = flag('buildings');
const outPath = path.resolve(arg('out', 'print-sample.stl'));

const BBOX = { minLon: -74.012, minLat: 40.7, maxLon: -73.98, maxLat: 40.73 };
const PLANE_WIDTH = 10;
const PLANE_HEIGHT = 10 * ((BBOX.maxLat - BBOX.minLat) / (BBOX.maxLon - BBOX.minLon));

// A terrain built through the real pipeline: synthetic Terrain-RGB -> the app's own
// filter -> vertex displacement, exactly as MapCanvas does it.
const TERRAIN_PX = 256;
const imageData = makeImageData(TERRAIN_PX, TERRAIN_PX, (x, y) => {
  const u = x / TERRAIN_PX;
  const v = y / TERRAIN_PX;
  return (
    900 +
    420 * Math.sin(u * Math.PI * 2) * Math.cos(v * Math.PI * 1.5) +
    180 * Math.sin(u * 11) * Math.sin(v * 9)
  );
});
const heights = applyTerrainFilter(imageData, TERRAIN_PX, TERRAIN_PX, 'median');

let minElev = Infinity;
let maxElev = -Infinity;
for (const h of heights) {
  if (h < minElev) minElev = h;
  if (h > maxElev) maxElev = h;
}
const baseScale = (PLANE_WIDTH * 0.25) / (maxElev - minElev);

const terrain = new THREE.PlaneGeometry(PLANE_WIDTH, PLANE_HEIGHT, segments, segments);
const pos = terrain.attributes.position.array as Float32Array;
for (let i = 0; i < pos.length / 3; i++) {
  const col = i % (segments + 1);
  const row = Math.floor(i / (segments + 1));
  const px = Math.min(TERRAIN_PX - 1, Math.round((col / segments) * (TERRAIN_PX - 1)));
  const py = Math.min(TERRAIN_PX - 1, Math.round((row / segments) * (TERRAIN_PX - 1)));
  pos[i * 3 + 2] = (heights[py * TERRAIN_PX + px] - minElev) * baseScale;
}
terrain.attributes.position.needsUpdate = true;

let buildings: THREE.BufferGeometry[] | undefined;
let buildingTriangles = 0;
if (withBuildings) {
  const fixture = JSON.parse(
    fs.readFileSync(
      path.resolve(__dirname, '../lib/__tests__/fixtures/buildings-manhattan-150.json'),
      'utf8'
    )
  );
  const merged = buildMergedBuildings(fixture.features as BuildingFeature[], {
    bbox: BBOX,
    planeWidth: PLANE_WIDTH,
    planeHeight: PLANE_HEIGHT,
    useRealScale: false,
    heightExaggeration: 1,
    terrainImageData: null,
    terrainWidth: 0,
    terrainHeight: 0,
  });
  buildings = merged.chunks;
  buildingTriangles = merged.triangleCount;
}

const solid = buildPrintableSolid({ terrain, buildings, modelWidthMm, baseThicknessMm });
const report = analyzeManifold(solid.geometry);

// The ground solid is one closed volume, so it takes the strict check. The full model
// is a *set* of volumes (ground + one prism per building) whose touching faces are
// coincident by design, so only boundary edges and total volume are meaningful there.
const groundReport = withBuildings
  ? analyzeManifold(buildPrintableSolid({ terrain, modelWidthMm, baseThicknessMm }).geometry)
  : report;

const stl = new STLExporter().parse(new THREE.Mesh(solid.geometry), { binary: true });
fs.writeFileSync(outPath, Buffer.from((stl as unknown as DataView).buffer ?? stl));

const ok = (b: boolean) => (b ? 'PASS' : 'FAIL');
console.log(`\nterrain grid   : ${segments}x${segments}`);
console.log(`buildings      : ${withBuildings ? `yes (${buildingTriangles} triangles)` : 'no'}`);
console.log(`triangles      : ${solid.triangleCount}`);
console.log(
  `size           : ${solid.sizeMm.x.toFixed(1)} x ${solid.sizeMm.z.toFixed(1)} x ` +
    `${solid.sizeMm.y.toFixed(1)} mm (base ${baseThicknessMm} mm)`
);
console.log('\nwhole model (ground + every building — a set of closed volumes):');
console.log(`  boundary edges   : ${report.boundaryEdges}   ${ok(report.boundaryEdges === 0)}`);
console.log(
  `  signed volume    : ${report.signedVolume.toFixed(1)} mm^3   ` +
    `${ok(report.signedVolume > 0)} (negative = inside-out)`
);
if (withBuildings) {
  console.log(
    `  coincident faces : ${report.nonManifoldEdges} edges shared by touching buildings ` +
      '(expected — slicers union overlapping solids)'
  );
}

console.log('\nground solid on its own (must be strictly manifold):');
console.log(
  `  boundary edges     : ${groundReport.boundaryEdges}   ${ok(groundReport.boundaryEdges === 0)}`
);
console.log(
  `  non-manifold edges : ${groundReport.nonManifoldEdges}   ` +
    `${ok(groundReport.nonManifoldEdges === 0)}`
);
console.log(
  `  inconsistent edges : ${groundReport.inconsistentEdges}   ` +
    `${ok(groundReport.inconsistentEdges === 0)}`
);
console.log(`\nwrote ${outPath} (${(fs.statSync(outPath).size / 1024).toFixed(0)} KB)\n`);

const watertight =
  report.boundaryEdges === 0 &&
  report.signedVolume > 0 &&
  groundReport.boundaryEdges === 0 &&
  groundReport.nonManifoldEdges === 0 &&
  groundReport.inconsistentEdges === 0;
if (!watertight) {
  console.error('NOT PRINTABLE — the solid failed at least one check above.');
  process.exit(1);
}
