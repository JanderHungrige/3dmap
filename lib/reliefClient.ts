/**
 * Typed client for the relief render service (doc 29).
 *
 * `fetch` and `sleep` are injected so the whole submit -> poll -> done sequence is
 * testable against a stub with no container and no real timers — the same shape doc 11's
 * worker protocol uses. Nothing here touches the DOM, so it runs in a route handler as
 * happily as in a component.
 */

/** three.js reports the real limit as gl.capabilities.maxTextureSize; this is the floor. */
export const DEFAULT_MAX_TEXTURE_SIZE = 4096;
const DEFAULT_TIMEOUT_MS = 15 * 60 * 1000;

export interface ReliefMeta {
  width: number;
  height: number;
  metersPerPixel: number;
  minElevation: number;
  scale: number;
  renderVersion: string;
}

export interface ReliefLevel {
  max_edge: number;
  pixels: number;
  /** null when the renderer has no measured timing constant — never a confident zero. */
  estimated_seconds: number | null;
}

export interface ReliefCapabilities {
  memory: { usable_bytes: number; source: string; limit_bytes: number | null };
  bound_by: 'memory' | 'texture' | 'source';
  default_level: string;
  levels: Record<string, ReliefLevel>;
  constants: {
    bytes_per_pixel: number;
    seconds_per_pixel: number | null;
    seconds_intercept: number;
  };
  /** The durations are fitted predictions, not a countdown. Say so in any UI. */
  estimates_are_predictions: boolean;
}

export type ReliefJobState = 'queued' | 'running' | 'done' | 'failed';

export interface ReliefJob {
  job_id: string;
  state: ReliefJobState;
  stage?: string;
  stages_done?: Record<string, number>;
  error?: string;
  cache_key?: string;
  queued_at?: number;
  started_at?: number;
  finished_at?: number;
}

export interface ReliefSubmission {
  job_id?: string;
  state: string;
  cache_key: string;
  cached?: boolean;
}

export interface ReliefRenderResult {
  blob: Blob;
  cacheKey: string;
  cached: boolean;
  jobId?: string;
}

export type ReliefParams = Record<string, string | number | boolean>;

/** Carries the renderer's own error code rather than flattening it to a string. */
export class ReliefError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status?: number
  ) {
    super(message);
    this.name = 'ReliefError';
  }
}

/**
 * Brisk while a short render might still finish, then backing off.
 *
 * A render takes minutes, so polling every second for all of it is pure noise on a box
 * that is already busy — and every poll is a React state update the frame loop has to
 * survive (doc 12).
 */
export function pollDelayMs(elapsedMs: number): number {
  if (elapsedMs < 10_000) return 1000;
  if (elapsedMs < 60_000) return 2000;
  return 5000;
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(finish, ms);
    function finish() {
      signal?.removeEventListener('abort', finish);
      clearTimeout(timer);
      resolve();
    }
    signal?.addEventListener('abort', finish, { once: true });
  });
}

export interface ReliefClientOptions {
  fetchFn?: typeof fetch;
  /** Same-origin by default: the renderer itself is not reachable from a browser. */
  baseUrl?: string;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => number;
}

export function createReliefClient(options: ReliefClientOptions = {}) {
  const doFetch = options.fetchFn ?? globalThis.fetch;
  const base = options.baseUrl ?? '/api/relief';
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? (() => Date.now());

  async function request(url: string, init?: RequestInit): Promise<Response> {
    try {
      return await doFetch(url, init);
    } catch {
      // A dead sidecar is a typed outcome, not a raw TypeError from fetch.
      throw new ReliefError('renderer_unreachable', 'the render service is unreachable');
    }
  }

  async function failFrom(res: Response): Promise<never> {
    const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    throw new ReliefError(
      body.error ?? 'upstream_error',
      body.message ?? `the render service returned ${res.status}`,
      res.status
    );
  }

  async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
    const res = await request(url, { signal });
    if (!res.ok) await failFrom(res);
    return (await res.json()) as T;
  }

  async function getBlob(url: string, signal?: AbortSignal): Promise<Blob> {
    const res = await request(url, { signal });
    if (!res.ok) await failFrom(res);
    return res.blob();
  }

  /**
   * What this renderer will offer, for this client.
   *
   * `maxTextureSize` should come from the three.js renderer that will hold the texture —
   * `useThree((state) => state.gl).capabilities.maxTextureSize` — not from a throwaway
   * canvas, which can report a different limit than the context actually used.
   */
  async function fetchCapabilities(
    opts: { maxTextureSize?: number; sourcePixels?: number; signal?: AbortSignal } = {}
  ): Promise<ReliefCapabilities> {
    const query = new URLSearchParams();
    if (opts.maxTextureSize) query.set('max_texture_px', String(opts.maxTextureSize));
    if (opts.sourcePixels) query.set('source_pixels', String(opts.sourcePixels));
    const suffix = query.toString() ? `?${query}` : '';
    return getJson<ReliefCapabilities>(`${base}/capabilities${suffix}`, opts.signal);
  }

  async function submitRender(opts: {
    heightmapPng: Uint8Array | Blob;
    meta: ReliefMeta;
    params?: ReliefParams;
    signal?: AbortSignal;
  }): Promise<ReliefSubmission> {
    const form = new FormData();
    const png =
      opts.heightmapPng instanceof Blob
        ? opts.heightmapPng
        : // The cast is TS's SharedArrayBuffer variance, not a real ambiguity: a
          // Uint8Array is always a valid BlobPart at runtime.
          new Blob([opts.heightmapPng as BlobPart], { type: 'image/png' });
    form.append('heightmap', png, 'heightmap.png');
    form.append('meta', JSON.stringify(opts.meta));
    if (opts.params) form.append('params', JSON.stringify(opts.params));

    const res = await request(`${base}/render`, {
      method: 'POST',
      body: form,
      signal: opts.signal,
    });
    if (!res.ok) await failFrom(res);
    return (await res.json()) as ReliefSubmission;
  }

  const fetchJob = (jobId: string, signal?: AbortSignal) =>
    getJson<ReliefJob>(`${base}/jobs/${jobId}`, signal);

  /** By job id: distinguishes "not ready" (409) from "evicted" (410). */
  const fetchResult = (jobId: string, signal?: AbortSignal) =>
    getBlob(`${base}/jobs/${jobId}/result`, signal);

  /** By cache key: the only way to collect a result that never had a job. */
  const fetchResultByKey = (cacheKey: string, signal?: AbortSignal) =>
    getBlob(`${base}/results/${cacheKey}`, signal);

  function assertLive(signal?: AbortSignal): void {
    if (signal?.aborted) throw new ReliefError('aborted', 'the render was cancelled');
  }

  /** Poll until the job leaves a non-terminal state, or give up saying why. */
  async function awaitJob(
    jobId: string,
    startedAt: number,
    opts: { timeoutMs: number; signal?: AbortSignal; onProgress?: (job: ReliefJob) => void }
  ): Promise<void> {
    for (;;) {
      assertLive(opts.signal);
      const elapsed = now() - startedAt;
      if (elapsed > opts.timeoutMs) {
        throw new ReliefError(
          'timeout',
          `the render did not finish within ${Math.round(opts.timeoutMs / 1000)}s`
        );
      }
      await sleep(pollDelayMs(elapsed), opts.signal);
      assertLive(opts.signal);

      const job = await fetchJob(jobId, opts.signal);
      opts.onProgress?.(job);
      if (job.state === 'done') return;
      if (job.state === 'failed') {
        throw new ReliefError('render_failed', job.error ?? 'the render failed');
      }
    }
  }

  /** Submit, wait, and hand back the PNG. A cache hit skips the waiting entirely. */
  async function renderRelief(opts: {
    heightmapPng: Uint8Array | Blob;
    meta: ReliefMeta;
    params?: ReliefParams;
    signal?: AbortSignal;
    timeoutMs?: number;
    onProgress?: (job: ReliefJob) => void;
  }): Promise<ReliefRenderResult> {
    const startedAt = now();
    const submission = await submitRender(opts);

    if (submission.cached) {
      const blob = await fetchResultByKey(submission.cache_key, opts.signal);
      return { blob, cacheKey: submission.cache_key, cached: true };
    }

    const jobId = submission.job_id;
    if (!jobId) {
      throw new ReliefError('no_job_id', 'the render service accepted the job without an id');
    }
    await awaitJob(jobId, startedAt, {
      timeoutMs: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      signal: opts.signal,
      onProgress: opts.onProgress,
    });

    const blob = await fetchResult(jobId, opts.signal);
    return { blob, cacheKey: submission.cache_key, cached: false, jobId };
  }

  return {
    fetchCapabilities,
    submitRender,
    fetchJob,
    fetchResult,
    fetchResultByKey,
    renderRelief,
  };
}

export type ReliefClient = ReturnType<typeof createReliefClient>;
