/**
 * Turning the quality ladder into things a person can read.
 *
 * Doc 25 computes, per level, the largest safe matrix edge and a fitted time estimate.
 * The initiative's requirement is that *"'crazy' is an informed choice rather than a
 * dare"* — which is the difference between a level called `crazy` and one labelled
 * `crazy — 2048 px, ~1 m 15 s`. That difference lives entirely in this file.
 *
 * Pure on purpose: the labelling rules are the feature, so they are asserted rather than
 * eyeballed.
 */

import type { ReliefCapabilities, ReliefJob } from './reliefClient';

/**
 * Cheapest to most expensive.
 *
 * `levels` arrives as a JSON object and object key order is a property of the
 * serialiser, not a contract. Sorting a cost menu by whatever order the wire happened to
 * use is a bug waiting for an R library upgrade.
 */
export const LADDER_ORDER = ['low', 'mid', 'high', 'very_high', 'crazy'] as const;

/**
 * Display names. The wire keys come from `LADDER_FRACTIONS` in
 * `scripts/r/fit_cost_model.R:74`, which uses R's naming — `very_high`, not "very high".
 * Guessing that from the initiative's prose is exactly the mistake this map exists to
 * stop repeating: an unrecognised key is appended after `crazy`, so a wrong spelling
 * silently sorts the most expensive level into the middle of the menu.
 */
const LEVEL_LABELS: Record<string, string> = {
  low: 'low',
  mid: 'mid',
  high: 'high',
  very_high: 'very high',
  crazy: 'crazy',
};

export interface ReliefLevelOption {
  name: string;
  /** Menu text: the level, its edge, and an estimate visibly marked as one. */
  label: string;
  maxEdge: number;
  pixels: number;
  estimatedSeconds: number | null;
}

/** `null` is "no measured timing constant" (doc 25) — never a confident zero. */
export function formatDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return 'time unknown';

  const total = Math.round(seconds);
  if (total < 60) return `${total} s`;

  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return rest === 0 ? `${minutes} m` : `${minutes} m ${rest} s`;
}

/**
 * The menu, ordered by cost.
 *
 * A level the server sends that this file has never heard of is appended rather than
 * dropped: a ladder gaining a rung should show up as an unfamiliar option, not as
 * silence.
 */
export function levelOptions(caps: ReliefCapabilities): ReliefLevelOption[] {
  const known = LADDER_ORDER.filter((name) => caps.levels[name]);
  const extra = Object.keys(caps.levels).filter(
    (name) => !(LADDER_ORDER as readonly string[]).includes(name)
  );

  return [...known, ...extra].map((name) => {
    const level = caps.levels[name];
    const time = formatDuration(level.estimated_seconds);
    const estimate = level.estimated_seconds === null ? time : `~${time}`;

    return {
      name,
      label: `${LEVEL_LABELS[name] ?? name} — ${level.max_edge} px, ${estimate}`,
      maxEdge: level.max_edge,
      pixels: level.pixels,
      estimatedSeconds: level.estimated_seconds,
    };
  });
}

/**
 * Which level starts selected.
 *
 * The server's `default_level` wins, because the server is the side that measured the
 * memory. `high` is the initiative's default and the fallback; if even that is absent,
 * the cheapest offered level is better than nothing selected.
 */
export function defaultLevelName(caps: ReliefCapabilities): string {
  if (caps.levels[caps.default_level]) return caps.default_level;
  if (caps.levels.high) return 'high';
  return levelOptions(caps)[0]?.name ?? '';
}

/**
 * Why the ceiling is where it is.
 *
 * "Why is the maximum only this?" is the first question a cap provokes, and the honest
 * answer differs per client — the shared box, this browser's GPU, or the heightmap
 * itself.
 */
export function describeBoundBy(caps: ReliefCapabilities): string {
  switch (caps.bound_by) {
    case 'texture':
      return "capped by this browser's WebGL texture limit";
    case 'source':
      return 'capped by the heightmap — shading beyond it would invent detail';
    case 'memory':
    default:
      return `capped by the renderer's measured memory (${caps.memory.source})`;
  }
}

/**
 * What the render is doing right now.
 *
 * The observed stage, never a predicted percentage: `ambient_shade` dominates the
 * runtime, so a bare spinner reads as hung for most of a render, and a fitted percentage
 * would look smoother while lying whenever the shared box is busy.
 */
export function formatJobStatus(job: ReliefJob | null): string {
  if (!job) return '';

  switch (job.state) {
    case 'queued':
      return 'queued';
    case 'running':
      return job.stage ? `running · ${job.stage}` : 'running · starting';
    case 'done':
      return 'done';
    case 'failed':
      return `failed — ${job.error ?? 'no reason given'}`;
    default:
      return job.state;
  }
}
