/**
 * The 2D poster path is gone, and stays gone.
 *
 * A removal is the one kind of change nothing else tests: the type checker cannot see a
 * deleted file, and the remaining code compiles perfectly well beside a resurrected one.
 * This asserts the absence so a later merge cannot quietly bring it back.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(__dirname, '../..');
const read = (p: string) => readFileSync(path.join(REPO, p), 'utf8');

describe('the 2D poster path is retired', () => {
  it('has no rayshader-render route', () => {
    expect(existsSync(path.join(REPO, 'app/api/rayshader-render'))).toBe(false);
  });

  it('has no render_map.R — it fetched its own tiles, which is the duplication the initiative removed', () => {
    expect(existsSync(path.join(REPO, 'scripts/render_map.R'))).toBe(false);
  });

  it('has no RAYSHADER_SETUP.md, which described the route as a fake-SVG placeholder', () => {
    expect(existsSync(path.join(REPO, 'RAYSHADER_SETUP.md'))).toBe(false);
  });

  it('narrows viewMode so a stray reference is a compile error, not a grep', () => {
    const page = read('app/page.tsx');
    expect(page).not.toMatch(/'rayshader'/);
  });

  it('keeps no poster state or handler in the page', () => {
    const page = read('app/page.tsx');
    for (const symbol of [
      'rayshaderImage',
      'rayshaderLoading',
      'rayshaderError',
      'handleGenerateRayshader',
    ]) {
      expect(page, `${symbol} should be gone`).not.toContain(symbol);
    }
  });

  it('offers no button to the removed path', () => {
    expect(read('app/page.tsx')).not.toMatch(/Generate Rayshader Map/);
  });

  it('no longer calls the deleted endpoint from anywhere', () => {
    expect(read('app/page.tsx')).not.toContain('/api/rayshader-render');
  });

  it('does not still describe the route as a placeholder returning fake SVGs', () => {
    // The claim that outlived its subject by three waves.
    expect(read('CLAUDE.md')).not.toMatch(/fake SVG/i);
  });
});
