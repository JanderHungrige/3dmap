/**
 * Benchmark: old vs new Hampel filter at 512², 1024² and 2048².
 *
 * Run with:  npx tsx scripts/bench-terrain-filter.ts
 *        or: npx vite-node scripts/bench-terrain-filter.ts
 *
 * Prints wall-clock milliseconds for the pre-optimization reference and the
 * current implementation, plus the speed-up factor. Numbers recorded in
 * .mdd/docs/09-fast-hampel-filter.md come from this script.
 */
import { applyHampelFilter } from '../lib/terrainFilters';
import { applyHampelFilterReference } from '../lib/__tests__/hampelReference';
import { TERRAINS } from '../lib/__tests__/terrainFixtures';

const SIZES = [512, 1024, 2048];
const terrain = TERRAINS.find((t) => t.name === 'spikes')!;

const RUNS = 3;

/**
 * Best-of-N wall clock. A single timed pass at 2048² is dominated by GC of the
 * ~16 MB fixture buffers from the previous pass, which swamps the signal.
 */
function bestOf(fn: () => void, runs = RUNS): number {
  let best = Infinity;
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    fn();
    const dt = performance.now() - t0;
    if (dt < best) best = dt;
  }
  return best;
}

console.log('Hampel filter benchmark — terrain fixture: "spikes"\n');
console.log('   size |        old |        new |  speed-up');
console.log('  ------+------------+------------+----------');

for (const size of SIZES) {
  const img = terrain.make(size, size);

  // One warm-up pass each so JIT state is comparable.
  applyHampelFilterReference(img, size, size);
  applyHampelFilter(img, size, size);

  const oldMs = bestOf(() => applyHampelFilterReference(img, size, size));
  const newMs = bestOf(() => applyHampelFilter(img, size, size));

  console.log(
    `  ${String(size).padStart(5)} | ${oldMs.toFixed(0).padStart(7)} ms | ` +
      `${newMs.toFixed(0).padStart(7)} ms | ${(oldMs / newMs).toFixed(1).padStart(6)}x`
  );
}
