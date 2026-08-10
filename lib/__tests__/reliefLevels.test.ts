/**
 * The labelling rules. These are assertions rather than eyeballing because the whole
 * point of the ladder is that the user is told the cost before paying it — a menu that
 * rounds a null estimate to "0 s" is worse than one with no numbers at all.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  LADDER_ORDER,
  levelOptions,
  describeBoundBy,
  formatDuration,
  formatJobStatus,
  defaultLevelName,
} from '../reliefLevels';
import type { ReliefCapabilities, ReliefJob } from '../reliefClient';

function caps(over: Partial<ReliefCapabilities> = {}): ReliefCapabilities {
  return {
    memory: { usable_bytes: 1_500_000_000, source: 'cgroup v2', limit_bytes: 1_572_864_000 },
    bound_by: 'memory',
    default_level: 'high',
    levels: {
      low: { max_edge: 307, pixels: 94249, estimated_seconds: 1.7 },
      mid: { max_edge: 614, pixels: 376996, estimated_seconds: 6.7 },
      high: { max_edge: 1024, pixels: 1048576, estimated_seconds: 18.7 },
      very_high: { max_edge: 1536, pixels: 2359296, estimated_seconds: 42.1 },
      crazy: { max_edge: 2048, pixels: 4194304, estimated_seconds: 74.8 },
    },
    constants: { bytes_per_pixel: 720, seconds_per_pixel: 1.784e-5, seconds_intercept: 0.4 },
    estimates_are_predictions: true,
    ...over,
  };
}

describe('LADDER_ORDER', () => {
  it('spells every level exactly as the R source names it', () => {
    // Found the hard way: the wire key is `very_high`, and an invented fixture spelled it
    // "very high". An unrecognised key is appended after `crazy`, so the wrong spelling
    // silently sorted the most expensive level into the middle of a cost menu. Reading
    // the R file is the only version of this test that cannot drift.
    const r = readFileSync(path.resolve(__dirname, '../../scripts/r/fit_cost_model.R'), 'utf8');
    const line = r.match(/LADDER_FRACTIONS\s*<-\s*c\(([^)]*)\)/)?.[1];
    expect(line, 'LADDER_FRACTIONS not found in fit_cost_model.R').toBeDefined();

    const names = [...line!.matchAll(/(\w+)\s*=/g)].map((m) => m[1]);
    expect(names).toEqual([...LADDER_ORDER]);
  });
});

describe('levelOptions', () => {
  it('orders cheapest to most expensive regardless of key order on the wire', () => {
    const scrambled = caps();
    scrambled.levels = {
      crazy: scrambled.levels.crazy,
      low: scrambled.levels.low,
      high: scrambled.levels.high,
      mid: scrambled.levels.mid,
      very_high: scrambled.levels.very_high,
    } as ReliefCapabilities['levels'];

    expect(levelOptions(scrambled).map((o) => o.name)).toEqual([...LADDER_ORDER]);
  });

  it('labels each level with its edge and an estimate marked as one', () => {
    const high = levelOptions(caps()).find((o) => o.name === 'high')!;
    expect(high.label).toContain('1024');
    expect(high.label).toContain('~');
    expect(high.maxEdge).toBe(1024);
  });

  it('says the time is unknown rather than inventing a zero', () => {
    const c = caps();
    c.levels.high = { ...c.levels.high, estimated_seconds: null };
    const high = levelOptions(c).find((o) => o.name === 'high')!;

    expect(high.label).toMatch(/unknown/i);
    expect(high.label).not.toMatch(/0\s*s/);
    expect(high.estimatedSeconds).toBeNull();
  });

  it('appends an unrecognised level instead of dropping it', () => {
    const c = caps();
    c.levels = { ...c.levels, insane: { max_edge: 4096, pixels: 16777216, estimated_seconds: 300 } };

    const names = levelOptions(c).map((o) => o.name);
    expect(names).toContain('insane');
    expect(names[names.length - 1]).toBe('insane');
  });

  it('returns an empty list when the ladder is empty, without throwing', () => {
    expect(levelOptions(caps({ levels: {} }))).toEqual([]);
  });
});

describe('defaultLevelName', () => {
  it("takes the server's default, because the server measured the memory", () => {
    expect(defaultLevelName(caps({ default_level: 'mid' }))).toBe('mid');
  });

  it("falls back to 'high' when the server names a level it did not send", () => {
    expect(defaultLevelName(caps({ default_level: 'nonsense' }))).toBe('high');
  });

  it('falls back to the cheapest offered level when high is absent too', () => {
    const c = caps({ default_level: 'nonsense' });
    c.levels = { low: c.levels.low, mid: c.levels.mid };
    expect(defaultLevelName(c)).toBe('low');
  });
});

describe('describeBoundBy', () => {
  it('names the browser when the GPU texture limit is the binding constraint', () => {
    expect(describeBoundBy(caps({ bound_by: 'texture' }))).toMatch(/texture/i);
  });

  it('names memory, and says whose', () => {
    expect(describeBoundBy(caps({ bound_by: 'memory' }))).toMatch(/memor/i);
  });

  it('explains the source bound as the heightmap having no more detail', () => {
    expect(describeBoundBy(caps({ bound_by: 'source' }))).toMatch(/heightmap|source|detail/i);
  });
});

describe('formatDuration', () => {
  it('keeps sub-minute times in seconds', () => {
    expect(formatDuration(18.7)).toBe('19 s');
  });

  it('splits longer times into minutes and seconds', () => {
    expect(formatDuration(195)).toBe('3 m 15 s');
  });

  it('renders a whole number of minutes without a dangling zero', () => {
    expect(formatDuration(120)).toBe('2 m');
  });

  it('reports unknown for null rather than zero', () => {
    expect(formatDuration(null)).toMatch(/unknown/i);
  });
});

describe('formatJobStatus', () => {
  const job = (over: Partial<ReliefJob>): ReliefJob => ({
    job_id: 'j1',
    state: 'running',
    ...over,
  });

  it('shows the observed stage while running', () => {
    expect(formatJobStatus(job({ stage: 'ambient_shade' }))).toMatch(/ambient_shade/);
  });

  it('says queued before a worker picks it up', () => {
    expect(formatJobStatus(job({ state: 'queued', stage: undefined }))).toMatch(/queued/i);
  });

  it('reports running without a stage rather than rendering "undefined"', () => {
    const text = formatJobStatus(job({ stage: undefined }));
    expect(text).not.toMatch(/undefined/);
    expect(text).toMatch(/running|starting/i);
  });

  it('surfaces the failure message, which is the only clue the user gets', () => {
    expect(formatJobStatus(job({ state: 'failed', error: 'out of memory' }))).toMatch(
      /out of memory/
    );
  });

  it('reports done', () => {
    expect(formatJobStatus(job({ state: 'done' }))).toMatch(/done|complete/i);
  });

  it('is empty for no job at all', () => {
    expect(formatJobStatus(null)).toBe('');
  });
});
