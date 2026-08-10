/**
 * The contract that actually matters: TypeScript packs, R reads back metres.
 *
 * Each side has its own unit tests, and both can pass while the pair disagrees — a
 * transposed axis, a byte order, a truncated float in the sidecar. The R suite found
 * exactly that last one during Wave 1: `jsonlite::toJSON` defaults to `digits = 4` and
 * silently rounded `scale` from 0.0076295 to 0.0076, a 0.4 % error that read as a 1.9 m
 * elevation shift. `JSON.stringify` does not truncate, which is why the sidecar is
 * written from this side.
 *
 * Skips itself when R is unavailable, so CI without an R toolchain stays green.
 */
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { packHeights, type PackedHeightmap } from '../heightmapCodec';
import { buildReliefRequest, type PngEncoder } from '../reliefRequest';

const R_CANDIDATES = ['/Users/jwh/miniconda3/envs/3dmap/bin/Rscript', 'Rscript'];

function findRscript(): string | null {
  for (const candidate of R_CANDIDATES) {
    try {
      execFileSync(candidate, ['-e', 'cat(1)'], { stdio: 'pipe' });
      return candidate;
    } catch {
      /* try the next one */
    }
  }
  return null;
}

const RSCRIPT = findRscript();
const REPO = path.resolve(__dirname, '../..');
const describeWithR = RSCRIPT && existsSync(path.join(REPO, 'scripts/r/heightmap.R'))
  ? describe
  : describe.skip;

/** Write a packed heightmap to disk exactly as the app will: PNG + JSON sidecar. */
function writePacked(dir: string, packed: PackedHeightmap): { png: string; meta: string } {
  const png = new PNG({ width: packed.meta.width, height: packed.meta.height });
  png.data = Buffer.from(packed.rgba.buffer, packed.rgba.byteOffset, packed.rgba.length);

  const pngPath = path.join(dir, 'heightmap.png');
  const metaPath = path.join(dir, 'heightmap.json');
  writeFileSync(pngPath, PNG.sync.write(png));
  writeFileSync(metaPath, JSON.stringify(packed.meta));
  return { png: pngPath, meta: metaPath };
}

/** Ask R to decode and report back, so the assertion is on R's numbers. */
function decodeInR(files: { png: string; meta: string }): {
  dim: [number, number];
  values: number[];
  metersPerPixel: number;
} {
  const script = `
    suppressPackageStartupMessages({library(png); library(jsonlite)})
    source("${path.join(REPO, 'scripts/r/heightmap.R')}")
    out <- read_heightmap_png("${files.png}", "${files.meta}")
    cat(toJSON(list(
      dim = dim(out$mat),
      values = as.vector(out$mat),
      metersPerPixel = out$meta$metersPerPixel
    ), auto_unbox = TRUE, digits = NA))
  `;
  return JSON.parse(execFileSync(RSCRIPT!, ['-e', script], { encoding: 'utf8' }));
}

function terrain(width: number, height: number, relief: number): Float32Array {
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      out[y * width + x] =
        200 + relief * (0.5 * Math.sin((x / width) * 5) * Math.cos((y / height) * 3));
    }
  }
  return out;
}

describeWithR('heightmap codec — TypeScript to R', () => {
  it('delivers the same elevations R-side, to a decimetre', () => {
    const [w, h] = [23, 17];
    const heights = terrain(w, h, 1400);
    const packed = packHeights(heights, w, h, {
      metersPerPixel: 9.55,
      renderVersion: 'xlang-1',
    });

    const dir = mkdtempSync(path.join(tmpdir(), 'hm-'));
    const decoded = decodeInR(writePacked(dir, packed));

    // R hands back rayshader's [x, y] orientation, so the set is what compares.
    const sentSorted = Array.from(heights).sort((a, b) => a - b);
    const gotSorted = [...decoded.values].sort((a, b) => a - b);

    expect(gotSorted).toHaveLength(sentSorted.length);
    const worst = Math.max(...gotSorted.map((v, i) => Math.abs(v - sentSorted[i])));
    expect(worst).toBeLessThanOrEqual(0.1);
  });

  it('transposes into rayshader orientation, so dims come back swapped', () => {
    const [w, h] = [12, 7];
    const packed = packHeights(terrain(w, h, 300), w, h, {
      metersPerPixel: 4.2,
      renderVersion: 'xlang-1',
    });

    const dir = mkdtempSync(path.join(tmpdir(), 'hm-'));
    const decoded = decodeInR(writePacked(dir, packed));

    expect(decoded.dim).toEqual([w, h]);
  });

  it('lands north where rayshader expects it', () => {
    // Row 0 (north) is low, the last row (south) is high. rayshader's y increases
    // northwards, so the low ground must come back in the LAST column.
    const [w, h] = [4, 2];
    const heights = new Float32Array([0, 0, 0, 0, 800, 800, 800, 800]);
    const packed = packHeights(heights, w, h, {
      metersPerPixel: 30,
      renderVersion: 'xlang-1',
    });

    const dir = mkdtempSync(path.join(tmpdir(), 'hm-'));
    const decoded = decodeInR(writePacked(dir, packed));

    // Column-major [x, y]: index = x + y * w
    const northSample = decoded.values[0 + 1 * w]; // y = 1 -> north
    const southSample = decoded.values[0 + 0 * w]; // y = 0 -> south
    expect(northSample).toBeCloseTo(0, 1);
    expect(southSample).toBeCloseTo(800, 1);
  });

  it('carries metersPerPixel through unrounded, since zscale depends on it', () => {
    const packed = packHeights(terrain(8, 8, 100), 8, 8, {
      metersPerPixel: 9.5546875,
      renderVersion: 'xlang-1',
    });

    const dir = mkdtempSync(path.join(tmpdir(), 'hm-'));
    const decoded = decodeInR(writePacked(dir, packed));

    expect(decoded.metersPerPixel).toBeCloseTo(9.5546875, 6);
  });

  it('keeps precision on a scale that a 4-digit serialiser would have ruined', () => {
    // The regression that motivated this file. A 500 m range gives scale ~0.0076295;
    // rounded to 0.0076 it shifts the top of the range by ~1.9 m.
    const heights = new Float32Array([0, 125, 250, 375, 500, 500]);
    const packed = packHeights(heights, 6, 1, {
      metersPerPixel: 9.55,
      renderVersion: 'xlang-1',
    });

    const dir = mkdtempSync(path.join(tmpdir(), 'hm-'));
    const decoded = decodeInR(writePacked(dir, packed));

    const got = [...decoded.values].sort((a, b) => a - b);
    expect(got[got.length - 1]).toBeCloseTo(500, 1);
  });
});

/**
 * The producer end (doc 30). The tests above pack an array by hand; these run the
 * function the UI actually calls, so the encoded blob and the derived `metersPerPixel`
 * are what R is asked to read — the last untested link before a render can be submitted.
 */
describeWithR('relief request — buildReliefRequest to R', () => {
  const BBOX = { minLon: 8.5, minLat: 47.35, maxLon: 8.6, maxLat: 47.45 };

  /** The browser canvas's stand-in, matching lib/__tests__/reliefRequest.test.ts. */
  const pngjsEncoder: PngEncoder = async (rgba, width, height) => {
    const png = new PNG({ width, height });
    png.data = Buffer.from(rgba.buffer, rgba.byteOffset, rgba.length);
    return new Blob([PNG.sync.write(png) as unknown as BlobPart], { type: 'image/png' });
  };

  async function writeRequest(dir: string, req: { heightmapPng: Blob; meta: unknown }) {
    const png = path.join(dir, 'heightmap.png');
    const meta = path.join(dir, 'heightmap.json');
    writeFileSync(png, Buffer.from(await req.heightmapPng.arrayBuffer()));
    writeFileSync(meta, JSON.stringify(req.meta));
    return { png, meta };
  }

  it('produces a png and sidecar R reads back to a decimetre', async () => {
    const [w, h] = [21, 13];
    const heights = terrain(w, h, 900);
    const req = await buildReliefRequest(
      {
        terrain: { heights, width: w, height: h, minElevation: 0, maxElevation: 0 },
        bbox: BBOX,
        renderVersion: 'req-xlang-1',
      },
      pngjsEncoder
    );

    const dir = mkdtempSync(path.join(tmpdir(), 'rr-'));
    const decoded = decodeInR(await writeRequest(dir, req));

    const sent = Array.from(heights).sort((a, b) => a - b);
    const got = [...decoded.values].sort((a, b) => a - b);
    expect(got).toHaveLength(sent.length);
    expect(Math.max(...got.map((v, i) => Math.abs(v - sent[i])))).toBeLessThanOrEqual(0.1);
  });

  it('hands R a metersPerPixel it accepts and reports back unchanged', async () => {
    const [w, h] = [16, 9];
    const req = await buildReliefRequest(
      {
        terrain: { heights: terrain(w, h, 400), width: w, height: h, minElevation: 0, maxElevation: 0 },
        bbox: BBOX,
        renderVersion: 'req-xlang-1',
      },
      pngjsEncoder
    );

    const dir = mkdtempSync(path.join(tmpdir(), 'rr-'));
    const decoded = decodeInR(await writeRequest(dir, req));

    // The sidecar validator (scripts/r/heightmap.R:30) rejects a non-finite value, so
    // reaching this assertion at all is half the point.
    expect(decoded.metersPerPixel).toBeCloseTo(req.meta.metersPerPixel, 9);
    expect(decoded.metersPerPixel).toBeGreaterThan(0);
  });
});
