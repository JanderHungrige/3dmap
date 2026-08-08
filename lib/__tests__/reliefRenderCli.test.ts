/**
 * The full chain the renderer will actually run: the app packs a heightmap (doc 20),
 * the CLI decodes and shades it (doc 21), a relief PNG comes out.
 *
 * This is the integration each side's unit tests cannot cover — it is where a
 * transposed axis or a mis-parsed flag shows up. Skips when R is unavailable.
 */
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { packHeights } from '../heightmapCodec';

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

interface CliReport {
  path: string;
  width: number;
  height: number;
  timings: Record<string, number>;
}

function terrain(w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      out[y * w + x] = 400 + 900 * (0.5 * Math.sin(x / 6) * Math.cos(y / 4));
    }
  }
  return out;
}

/** Pack a heightmap to disk and run the renderer over it. */
function render(w: number, h: number, extraArgs: string[] = []): CliReport & { out: string } {
  const dir = mkdtempSync(path.join(tmpdir(), 'relief-'));
  const packed = packHeights(terrain(w, h), w, h, {
    metersPerPixel: 9.55,
    renderVersion: 'cli-1',
  });

  const png = new PNG({ width: w, height: h });
  png.data = Buffer.from(packed.rgba.buffer, packed.rgba.byteOffset, packed.rgba.length);
  const heightmapPath = path.join(dir, 'h.png');
  const metaPath = path.join(dir, 'h.json');
  const outPath = path.join(dir, 'relief.png');
  writeFileSync(heightmapPath, PNG.sync.write(png));
  writeFileSync(metaPath, JSON.stringify(packed.meta));

  const stdout = execFileSync(
    RSCRIPT!,
    [CLI, '--heightmap', heightmapPath, '--meta', metaPath, '--out', outPath, ...extraArgs],
    { encoding: 'utf8' }
  );

  return { ...(JSON.parse(stdout) as CliReport), out: outPath };
}

describeWithR('render_cli.R', () => {
  it('turns a packed heightmap into a relief png', () => {
    const report = render(40, 32, ['--no-ambient']);

    expect(existsSync(report.out)).toBe(true);
    expect(statSync(report.out).size).toBeGreaterThan(1000);
    expect(report.width).toBe(40);
    expect(report.height).toBe(32);
  });

  it('reports a timing for every stage it ran', () => {
    const report = render(40, 32, ['--no-ambient']);

    expect(Object.keys(report.timings)).toEqual(
      expect.arrayContaining(['sphere_shade', 'height_overlay', 'ray_shade', 'save', 'total'])
    );
    expect(report.timings.total).toBeGreaterThan(0);
    expect(report.timings.ambient_shade).toBeUndefined();
  });

  it('runs ambient occlusion when it is not suppressed', () => {
    const report = render(32, 24, ['--ambient-sunbreaks', '4']);

    expect(report.timings.ambient_shade).toBeGreaterThan(0);
  });

  it('honours --max-edge', () => {
    const report = render(80, 40, ['--no-ambient', '--max-edge', '32']);

    expect(Math.max(report.width, report.height)).toBeLessThanOrEqual(32);
  });

  it('fails loudly on a missing heightmap rather than writing a broken png', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'relief-'));
    expect(() =>
      execFileSync(
        RSCRIPT!,
        [
          CLI,
          '--heightmap', path.join(dir, 'nope.png'),
          '--meta', path.join(dir, 'nope.json'),
          '--out', path.join(dir, 'out.png'),
        ],
        { encoding: 'utf8', stdio: 'pipe' }
      )
    ).toThrow();
  });

  it('exits with a usage code when required arguments are missing', () => {
    let status = 0;
    try {
      execFileSync(RSCRIPT!, [CLI, '--out', '/tmp/x.png'], { stdio: 'pipe' });
    } catch (e) {
      status = (e as { status: number }).status;
    }
    expect(status).toBe(2);
  });
});
