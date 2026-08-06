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

// The fixture is the first 150 of Manhattan's 10,540 buildings, so it covers only a
// small patch of the original bbox. Framing the sample on the buildings' own extent
// makes the model actually show a city instead of mostly-empty terrain.
const fixture = JSON.parse(
  fs.readFileSync(
    path.resolve(__dirname, '../lib/__tests__/fixtures/buildings-manhattan-150.json'),
    'utf8'
  )
);
const features = fixture.features as BuildingFeature[];

const extent = { minLon: Infinity, minLat: Infinity, maxLon: -Infinity, maxLat: -Infinity };
for (const f of features) {
  for (const [lon, lat] of (f.geometry.coordinates as unknown as number[][][])[0]) {
    extent.minLon = Math.min(extent.minLon, lon);
    extent.minLat = Math.min(extent.minLat, lat);
    extent.maxLon = Math.max(extent.maxLon, lon);
    extent.maxLat = Math.max(extent.maxLat, lat);
  }
}
const padLon = (extent.maxLon - extent.minLon) * 0.05;
const padLat = (extent.maxLat - extent.minLat) * 0.05;
const BBOX = {
  minLon: extent.minLon - padLon,
  minLat: extent.minLat - padLat,
  maxLon: extent.maxLon + padLon,
  maxLat: extent.maxLat + padLat,
};
const PLANE_WIDTH = 10;
const PLANE_HEIGHT = 10 * ((BBOX.maxLat - BBOX.minLat) / (BBOX.maxLon - BBOX.minLon));

// The app hardcodes real-scale (app/page.tsx:24), and that is the only branch where
// terrain and building elevations share a scale factor. Mirror it exactly, or the
// buildings end up on a different vertical scale from the ground they stand on.
const USE_REAL_SCALE = true;

/** Haversine, as MapCanvas uses for the terrain's horizontal extent. */
function distanceMeters(lon1: number, lat1: number, lon2: number, lat2: number) {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
const avgLat = (BBOX.minLat + BBOX.maxLat) / 2;
const horizontalMeters = distanceMeters(BBOX.minLon, avgLat, BBOX.maxLon, avgLat);
const realScale = PLANE_WIDTH / horizontalMeters;

// A terrain built through the real pipeline: synthetic Terrain-RGB -> the app's own
// filter -> vertex displacement, exactly as MapCanvas does it.
// Relief sized for a city, not a mountain range: at real scale a 1 km-tall landscape
// would dwarf 50 m buildings into invisibility, which is exactly what the first version
// of this script did.
const TERRAIN_PX = 256;
const imageData = makeImageData(TERRAIN_PX, TERRAIN_PX, (x, y) => {
  const u = x / TERRAIN_PX;
  const v = y / TERRAIN_PX;
  return (
    30 +
    45 * Math.sin(u * Math.PI * 2) * Math.cos(v * Math.PI * 1.5) +
    18 * Math.sin(u * 7) * Math.sin(v * 5)
  );
});
const heights = applyTerrainFilter(imageData, TERRAIN_PX, TERRAIN_PX, 'median');

let minElev = Infinity;
let maxElev = -Infinity;
for (const h of heights) {
  if (h < minElev) minElev = h;
  if (h > maxElev) maxElev = h;
}
// Real-scale: 1 m of elevation maps to the same world units as 1 m horizontally.
const baseScale = realScale;

const terrain = new THREE.PlaneGeometry(PLANE_WIDTH, PLANE_HEIGHT, segments, segments);
const pos = terrain.attributes.position.array as Float32Array;
for (let i = 0; i < pos.length / 3; i++) {
  const col = i % (segments + 1);
  const row = Math.floor(i / (segments + 1));
  const px = Math.min(TERRAIN_PX - 1, Math.round((col / segments) * (TERRAIN_PX - 1)));
  const py = Math.min(TERRAIN_PX - 1, Math.round((row / segments) * (TERRAIN_PX - 1)));
  // Real-scale uses raw metres (no min offset) — same as MapCanvas.
  pos[i * 3 + 2] = heights[py * TERRAIN_PX + px] * baseScale;
}
terrain.attributes.position.needsUpdate = true;

let buildings: THREE.BufferGeometry[] | undefined;
let buildingTriangles = 0;
if (withBuildings) {
  const merged = buildMergedBuildings(features, {
    bbox: BBOX,
    planeWidth: PLANE_WIDTH,
    planeHeight: PLANE_HEIGHT,
    useRealScale: USE_REAL_SCALE,
    heightExaggeration: 1,
    // Passing the terrain is what puts each building ON the ground. With null every
    // base elevation is 0 and the buildings end up buried inside the hillside.
    terrainImageData: imageData,
    terrainWidth: TERRAIN_PX,
    terrainHeight: TERRAIN_PX,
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
