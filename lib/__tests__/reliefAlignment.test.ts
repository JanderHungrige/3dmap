/**
 * The proof the initiative asked for: *"a mirrored or 90°-rotated relief is plausible
 * enough to ship by accident."*
 *
 * Four orientation conventions sit between the app's heightmap and the mesh's UVs — the
 * app's row-major north-first array, the RG-encoded PNG, rayshader's `[x = W→E,
 * y = S→N]` matrix (a transpose *and* a column reversal, `scripts/r/heightmap.R:68`), and
 * `PlaneGeometry`'s `uv.y = 1` edge. Composing them by reading the code produces a
 * plausible answer, and plausible is exactly the problem.
 *
 * So this measures instead. The fixture is built by the same `buildReliefRequest` the UI
 * calls, pushed through the real `render_cli.R`, and the output's pixels are checked
 * numerically.
 *
 * Two properties make the fixture able to fail:
 *
 *  - **Non-square** (96 × 64). A pure transpose maps a corner marker at (0,0) back onto
 *    itself, so a square fixture cannot detect one. Different dimensions can.
 *  - **A marker in exactly one quadrant**, off-centre in both axes. With the dimensions
 *    pinned, that pins every remaining rotation and reflection.
 *
 * A symmetric fixture passes under all eight dihedral transformations, which is why one
 * is not used.
 */
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { buildReliefRequest, type PngEncoder } from '../reliefRequest';
import type { FilteredTerrain } from '../useFilteredTerrain';

const R_CANDIDATES = ['/Users/jwh/miniconda3/envs/3dmap/bin/Rscript', 'Rscript'];

function findRscript(): string | null {
  for (const candidate of R_CANDIDATES) {
    try {
      execFileSync(candidate, ['-e', 'cat(1)'], { stdio: 'pipe' });
      return candidate;
    } catch {
      /* next */
    }
  }
  return null;
}

const RSCRIPT = findRscript();
const REPO = path.resolve(__dirname, '../..');
const CLI = path.join(REPO, 'scripts/r/render_cli.R');
const describeWithR = RSCRIPT && existsSync(CLI) ? describe : describe.skip;

const BBOX = { minLon: 8.5, minLat: 47.35, maxLon: 8.6, maxLat: 47.45 };
const WIDTH = 96;
const HEIGHT = 64;

/** Where the plateau sits, in heightmap cells. North-west, and clear of both midlines. */
const MARKER = { x0: 10, x1: 34, y0: 6, y1: 22 };

/** The browser canvas's stand-in — the encoder seam doc 30 exists for. */
const pngjsEncoder: PngEncoder = async (rgba, width, height) => {
  const png = new PNG({ width, height });
  png.data = Buffer.from(rgba.buffer, rgba.byteOffset, rgba.length);
  return new Blob([PNG.sync.write(png) as unknown as BlobPart], { type: 'image/png' });
};

/** Flat ground with one raised block in the north-west. */
function markedTerrain(): FilteredTerrain {
  const heights = new Float32Array(WIDTH * HEIGHT).fill(100);
  for (let y = MARKER.y0; y < MARKER.y1; y++) {
    for (let x = MARKER.x0; x < MARKER.x1; x++) heights[y * WIDTH + x] = 900;
  }
  return { heights, width: WIDTH, height: HEIGHT, minElevation: 100, maxElevation: 900 };
}

interface CliReport {
  path: string;
  width: number;
  height: number;
}

/** Run the real renderer over whatever the app would actually have sent. */
async function renderFixture(terrain: FilteredTerrain): Promise<{ report: CliReport; png: PNG }> {
  const dir = mkdtempSync(path.join(tmpdir(), 'align-'));
  const request = await buildReliefRequest(
    { terrain, bbox: BBOX, renderVersion: 'align-1' },
    pngjsEncoder
  );

  const heightmapPath = path.join(dir, 'h.png');
  const metaPath = path.join(dir, 'h.json');
  const outPath = path.join(dir, 'relief.png');
  writeFileSync(heightmapPath, Buffer.from(await request.heightmapPng.arrayBuffer()));
  writeFileSync(metaPath, JSON.stringify(request.meta));

  const stdout = execFileSync(
    RSCRIPT!,
    [CLI, '--heightmap', heightmapPath, '--meta', metaPath, '--out', outPath, '--no-ambient'],
    { encoding: 'utf8' }
  );

  return {
    report: JSON.parse(stdout) as CliReport,
    png: PNG.sync.read(await readFile(outPath)),
  };
}

/** Perceived brightness, so the assertion does not depend on the palette's hues. */
function luminanceAt(png: PNG, x: number, y: number): number {
  const o = (y * png.width + x) * 4;
  return 0.2126 * png.data[o] + 0.7152 * png.data[o + 1] + 0.0722 * png.data[o + 2];
}

/**
 * Centroid of the pixels that differ most from the image's typical tone.
 *
 * The raised block is the only feature, so the outlying pixels are the block (plus the
 * shadow it casts). Working from the deviation rather than from "bright" or "dark" keeps
 * this independent of which way the palette runs.
 */
function outlierCentroid(png: PNG): { x: number; y: number; fraction: number } {
  const lums: number[] = [];
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) lums.push(luminanceAt(png, x, y));
  }
  const sorted = [...lums].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const spread = sorted[sorted.length - 1] - sorted[0];
  const threshold = spread * 0.35;

  let sx = 0;
  let sy = 0;
  let n = 0;
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      if (Math.abs(luminanceAt(png, x, y) - median) > threshold) {
        sx += x;
        sy += y;
        n++;
      }
    }
  }
  return { x: sx / n, y: sy / n, fraction: n / lums.length };
}

describeWithR('relief alignment — the app to the rendered png', () => {
  it('keeps the heightmap dimensions, so no independent crop or transpose happened', async () => {
    const { report, png } = await renderFixture(markedTerrain());

    // A transpose would report 64 x 96. An independent re-crop would report neither.
    expect([report.width, report.height]).toEqual([WIDTH, HEIGHT]);
    expect([png.width, png.height]).toEqual([WIDTH, HEIGHT]);
  }, 120_000);

  it('lands the north-west plateau in the north-west of the render', async () => {
    const { png } = await renderFixture(markedTerrain());
    const centroid = outlierCentroid(png);

    // The block really is the only feature: it should be a meaningful part of the image
    // but nothing like all of it. If this fails the metric found noise, not the plateau,
    // and the assertions below would be meaningless.
    expect(centroid.fraction).toBeGreaterThan(0.02);
    expect(centroid.fraction).toBeLessThan(0.6);

    // The heart of the wave. A vertical flip puts this in the south, a horizontal mirror
    // in the east, a 180° rotation in both — each is a relief that looks entirely
    // plausible and is wrong.
    expect(centroid.y).toBeLessThan(HEIGHT / 2);
    expect(centroid.x).toBeLessThan(WIDTH / 2);
  }, 120_000);

  it('moves the feature when the fixture moves it, rather than passing by luck', async () => {
    // The mirror image of the first fixture. If the previous test passed because the
    // metric always reports the top-left, this one fails.
    const terrain = markedTerrain();
    const heights = new Float32Array(WIDTH * HEIGHT).fill(100);
    for (let y = HEIGHT - MARKER.y1; y < HEIGHT - MARKER.y0; y++) {
      for (let x = WIDTH - MARKER.x1; x < WIDTH - MARKER.x0; x++) heights[y * WIDTH + x] = 900;
    }
    const { png } = await renderFixture({ ...terrain, heights });
    const centroid = outlierCentroid(png);

    expect(centroid.y).toBeGreaterThan(HEIGHT / 2);
    expect(centroid.x).toBeGreaterThan(WIDTH / 2);
  }, 120_000);
});
