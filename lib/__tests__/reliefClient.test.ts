/**
 * Tests for the relief client (doc 29).
 *
 * fetch and sleep are both injected, so the whole submit -> poll -> done sequence runs
 * synchronously here with no container, no server and no timer left behind. compose_smoke.sh
 * then drives the same sequence through the real proxy against the real renderer.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  createReliefClient,
  ReliefError,
  pollDelayMs,
  type ReliefCapabilities,
  type ReliefJob,
} from '@/lib/reliefClient';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
const META = {
  width: 32,
  height: 24,
  metersPerPixel: 9.55,
  minElevation: 12.5,
  scale: 0.0125,
  renderVersion: 'client-test-1',
};

const CAPABILITIES: ReliefCapabilities = {
  memory: { usable_bytes: 1.05e9, source: 'cgroup-v2', limit_bytes: 1.5e9 },
  bound_by: 'memory',
  default_level: 'high',
  levels: {
    low: { max_edge: 465, pixels: 216508, estimated_seconds: 4.4 },
    high: { max_edge: 849, pixels: 721694, estimated_seconds: 13.4 },
  },
  constants: { bytes_per_pixel: 596.2, seconds_per_pixel: 1.784e-5, seconds_intercept: 0 },
  estimates_are_predictions: true,
};

/** One scripted answer. Not Partial<Response> — there, `json` is a method, not a value. */
interface StubResponse {
  status?: number;
  headers?: Record<string, string>;
  json?: unknown;
  bytes?: Uint8Array;
}

/** A fetch stub that answers a scripted sequence and records what it was asked. */
function stubFetch(responses: StubResponse[]) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  let i = 0;
  const fetchFn = vi.fn(async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const spec = responses[Math.min(i, responses.length - 1)];
    i += 1;
    const status = spec.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: new Headers(spec.headers ?? { 'content-type': 'application/json' }),
      json: async () => spec.json,
      blob: async () =>
        new Blob(spec.bytes ? [spec.bytes as BlobPart] : [], { type: 'image/png' }),
      arrayBuffer: async () => (spec.bytes ?? new Uint8Array()).buffer as ArrayBuffer,
      text: async () => JSON.stringify(spec.json ?? ''),
    } as unknown as Response;
  });
  return { fetchFn, calls };
}

function client(responses: Parameters<typeof stubFetch>[0]) {
  const { fetchFn, calls } = stubFetch(responses);
  const slept: number[] = [];
  const api = createReliefClient({
    fetchFn: fetchFn as unknown as typeof fetch,
    sleep: async (ms: number) => {
      slept.push(ms);
    },
  });
  return { api, calls, slept, fetchFn };
}

const job = (state: string, extra: Partial<ReliefJob> = {}): ReliefJob =>
  ({ job_id: 'a'.repeat(32), state, ...extra }) as ReliefJob;

// --- capabilities -------------------------------------------------------------------

describe('fetchCapabilities', () => {
  it('passes the client texture limit and source size upstream', async () => {
    const { api, calls } = client([{ json: CAPABILITIES }]);

    const caps = await api.fetchCapabilities({ maxTextureSize: 8192, sourcePixels: 2452353 });

    expect(caps.bound_by).toBe('memory');
    expect(calls[0].url).toContain('max_texture_px=8192');
    expect(calls[0].url).toContain('source_pixels=2452353');
  });

  it('omits a texture limit it was never given rather than inventing one', async () => {
    const { api, calls } = client([{ json: CAPABILITIES }]);

    await api.fetchCapabilities({});

    expect(calls[0].url).not.toContain('max_texture_px');
  });

  it('surfaces a renderer with no capacity as a typed error', async () => {
    const { api } = client([
      { status: 503, json: { error: 'no_capacity', message: 'no memory left to shade' } },
    ]);

    await expect(api.fetchCapabilities({})).rejects.toMatchObject({
      code: 'no_capacity',
      status: 503,
    });
  });
});

// --- submit --------------------------------------------------------------------------

describe('submitRender', () => {
  it('posts the heightmap and sidecar as multipart', async () => {
    const { api, calls } = client([
      { status: 202, json: { job_id: 'b'.repeat(32), state: 'queued', cache_key: 'c'.repeat(64) } },
    ]);

    const result = await api.submitRender({ heightmapPng: PNG, meta: META });

    expect(result.job_id).toBe('b'.repeat(32));
    expect(calls[0].init?.method).toBe('POST');
    const body = calls[0].init?.body as FormData;
    expect(body).toBeInstanceOf(FormData);
    expect(body.get('heightmap')).toBeInstanceOf(Blob);
    expect(JSON.parse(body.get('meta') as string).metersPerPixel).toBe(9.55);
  });

  it('reports a cache hit as such, with no job id to poll', async () => {
    const { api } = client([
      { status: 200, json: { state: 'done', cache_key: 'd'.repeat(64), cached: true } },
    ]);

    const result = await api.submitRender({ heightmapPng: PNG, meta: META });

    expect(result.cached).toBe(true);
    expect(result.job_id).toBeUndefined();
  });

  it('turns a rejected render into a typed error carrying the renderer message', async () => {
    const { api } = client([
      {
        status: 400,
        json: { error: 'max_edge_too_large', message: "max_edge 9000 exceeds this renderer's ceiling of 849" },
      },
    ]);

    await expect(
      api.submitRender({ heightmapPng: PNG, meta: META, params: { max_edge: 9000 } })
    ).rejects.toMatchObject({ code: 'max_edge_too_large', status: 400 });
  });
});

// --- polling ---------------------------------------------------------------------------

describe('pollDelayMs', () => {
  it('polls briskly at first, then backs off, then stops growing', () => {
    expect(pollDelayMs(0)).toBe(1000);
    expect(pollDelayMs(9_000)).toBe(1000);
    expect(pollDelayMs(11_000)).toBe(2000);
    expect(pollDelayMs(120_000)).toBe(5000);
    expect(pollDelayMs(3_600_000)).toBe(5000);
  });
});

describe('renderRelief', () => {
  it('submits, polls until done, and resolves with the png', async () => {
    const { api, slept } = client([
      { status: 202, json: { job_id: 'e'.repeat(32), state: 'queued', cache_key: 'f'.repeat(64) } },
      { json: job('running', { stage: 'sphere_shade' }) },
      { json: job('running', { stage: 'ray_shade' }) },
      { json: job('done', { cache_key: 'f'.repeat(64) }) },
      { headers: { 'content-type': 'image/png' }, bytes: PNG },
    ]);

    const out = await api.renderRelief({ heightmapPng: PNG, meta: META });

    expect(out.cached).toBe(false);
    expect(out.blob.type).toBe('image/png');
    expect(slept.length).toBeGreaterThan(0);
  });

  it('reports each stage as the renderer reaches it', async () => {
    const stages: string[] = [];
    const { api } = client([
      { status: 202, json: { job_id: 'e'.repeat(32), state: 'queued', cache_key: 'f'.repeat(64) } },
      { json: job('running', { stage: 'sphere_shade' }) },
      { json: job('running', { stage: 'ambient_shade' }) },
      { json: job('done') },
      { headers: { 'content-type': 'image/png' }, bytes: PNG },
    ]);

    await api.renderRelief({
      heightmapPng: PNG,
      meta: META,
      onProgress: (j) => {
        if (j.stage) stages.push(j.stage);
      },
    });

    expect(stages).toEqual(['sphere_shade', 'ambient_shade']);
  });

  it('skips polling entirely on a cache hit', async () => {
    const { api, calls, slept } = client([
      { status: 200, json: { state: 'done', cache_key: 'a'.repeat(64), cached: true } },
      { headers: { 'content-type': 'image/png' }, bytes: PNG },
    ]);

    const out = await api.renderRelief({ heightmapPng: PNG, meta: META });

    expect(out.cached).toBe(true);
    expect(slept).toEqual([]);
    // Submit, then straight to the result by cache key — no /jobs/ round trip.
    expect(calls.some((c) => c.url.includes('/jobs/'))).toBe(false);
  });

  it('rejects with the renderer reason when the job fails', async () => {
    const { api } = client([
      { status: 202, json: { job_id: 'e'.repeat(32), state: 'queued', cache_key: 'f'.repeat(64) } },
      { json: job('failed', { error: 'cannot allocate vector of size 1.2 Gb' }) },
    ]);

    await expect(api.renderRelief({ heightmapPng: PNG, meta: META })).rejects.toMatchObject({
      code: 'render_failed',
      message: expect.stringContaining('cannot allocate'),
    });
  });

  it('an evicted result is its own outcome, so a caller can just ask again', async () => {
    const { api } = client([
      { status: 202, json: { job_id: 'e'.repeat(32), state: 'queued', cache_key: 'f'.repeat(64) } },
      { json: job('done') },
      { status: 410, json: { error: 'result_evicted', message: 'no longer cached' } },
    ]);

    await expect(api.renderRelief({ heightmapPng: PNG, meta: META })).rejects.toMatchObject({
      code: 'result_evicted',
      status: 410,
    });
  });

  it('gives up after the timeout rather than polling a dead job forever', async () => {
    let clock = 0;
    const { fetchFn } = stubFetch([
      { status: 202, json: { job_id: 'e'.repeat(32), state: 'queued', cache_key: 'f'.repeat(64) } },
      { json: job('running', { stage: 'ray_shade' }) },
    ]);
    const api = createReliefClient({
      fetchFn: fetchFn as unknown as typeof fetch,
      sleep: async (ms: number) => {
        clock += ms;
      },
      now: () => clock,
    });

    await expect(
      api.renderRelief({ heightmapPng: PNG, meta: META, timeoutMs: 5000 })
    ).rejects.toMatchObject({ code: 'timeout' });
  });

  it('stops when the caller aborts, and does not keep polling', async () => {
    const controller = new AbortController();
    const { fetchFn } = stubFetch([
      { status: 202, json: { job_id: 'e'.repeat(32), state: 'queued', cache_key: 'f'.repeat(64) } },
      { json: job('running', { stage: 'ray_shade' }) },
    ]);
    const api = createReliefClient({
      fetchFn: fetchFn as unknown as typeof fetch,
      sleep: async () => {
        controller.abort();
      },
    });

    await expect(
      api.renderRelief({ heightmapPng: PNG, meta: META, signal: controller.signal })
    ).rejects.toMatchObject({ code: 'aborted' });

    const callsBefore = fetchFn.mock.calls.length;
    await new Promise((r) => setTimeout(r, 5));
    expect(fetchFn.mock.calls.length).toBe(callsBefore);
  });
});

// --- errors ----------------------------------------------------------------------------------

describe('ReliefError', () => {
  it('carries the renderer code and status rather than flattening to a string', () => {
    const err = new ReliefError('queue_full', 'the renderer is busy; retry shortly', 503);

    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe('queue_full');
    expect(err.status).toBe(503);
    expect(err.message).toContain('busy');
  });

  it('an unreachable renderer is a typed error, not a raw fetch rejection', async () => {
    const api = createReliefClient({
      fetchFn: (async () => {
        throw new TypeError('fetch failed');
      }) as unknown as typeof fetch,
      sleep: async () => {},
    });

    await expect(api.fetchCapabilities({})).rejects.toMatchObject({
      code: 'renderer_unreachable',
    });
  });
});
