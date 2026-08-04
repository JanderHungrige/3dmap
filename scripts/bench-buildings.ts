/**
 * Benchmark: per-building meshes vs merged chunks.
 *
 * Run with:  npm run bench:buildings [path/to/payload.json]
 *
 * Defaults to the committed 150-building fixture. For a realistic figure, capture a
 * dense city first:
 *
 *   curl -s -X POST https://3dmap-dev.jeanquestenterprise.de/api/fetch-mapbox-buildings \
 *     -H 'Content-Type: application/json' \
 *     -d '{"minLon":-74.012,"minLat":40.700,"maxLon":-73.980,"maxLat":40.730}' \
 *     -o /tmp/manhattan.json
 *   npm run bench:buildings /tmp/manhattan.json
 *
 * Numbers recorded in .mdd/docs/13-building-geometry-builder.md come from this script.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  buildMergedBuildings,
  createBuildingGeometries,
  disposeBuildingChunks,
  type BuildingFeature,
  type BuildingGeometryContext,
} from '../lib/buildingGeometry';

const payloadPath =
  process.argv[2] ?? path.join(__dirname, '../lib/__tests__/fixtures/buildings-manhattan-150.json');
const features = JSON.parse(fs.readFileSync(payloadPath, 'utf8')).features as BuildingFeature[];

const bbox = { minLon: -74.012, minLat: 40.7, maxLon: -73.98, maxLat: 40.73 };
const ctx: BuildingGeometryContext = {
  bbox,
  planeWidth: 10,
  planeHeight: 10 * ((bbox.maxLat - bbox.minLat) / (bbox.maxLon - bbox.minLon)),
  useRealScale: false,
  heightExaggeration: 1,
  terrainImageData: null,
  terrainWidth: 0,
  terrainHeight: 0,
};

function time(fn: () => void): number {
  const t0 = performance.now();
  fn();
  return performance.now() - t0;
}

console.log(`payload: ${payloadPath}`);
console.log(`buildings: ${features.length}\n`);

let perBuildingMeshes = 0;
let perBuildingTriangles = 0;
const beforeMs = time(() => {
  for (const f of features) {
    for (const g of createBuildingGeometries(f, ctx)) {
      perBuildingMeshes++;
      perBuildingTriangles += g.attributes.position.count / 3;
      g.dispose();
    }
  }
});

let merged!: ReturnType<typeof buildMergedBuildings>;
const afterMs = time(() => {
  merged = buildMergedBuildings(features, ctx);
});

const row = (label: string, calls: number, tris: number, ms: number) =>
  console.log(
    `  ${label.padEnd(16)} | ${String(calls).padStart(7)} | ${String(Math.round(tris)).padStart(9)} | ${ms.toFixed(0).padStart(6)} ms`
  );

console.log('  approach         | draw calls |  triangles |  build');
console.log('  -----------------+------------+------------+--------');
// Every building mesh casts a shadow, so it is drawn twice per frame.
row('per-building', perBuildingMeshes * 2, perBuildingTriangles, beforeMs);
row('merged chunks', merged.chunks.length * 2, merged.triangleCount, afterMs);

console.log(
  `\n  draw calls: ${perBuildingMeshes * 2} -> ${merged.chunks.length * 2}` +
    `  (${Math.round((perBuildingMeshes / merged.chunks.length) * 10) / 10}x fewer)`
);
console.log(
  `  triangles identical: ${merged.triangleCount === perBuildingTriangles ? 'yes' : 'NO'}`
);

disposeBuildingChunks(merged.chunks);
