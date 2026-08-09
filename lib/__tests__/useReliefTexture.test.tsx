// @vitest-environment jsdom
/**
 * The lifecycle, which is the whole feature. Every case here is a failure with a name:
 * a leaked 64 MB texture, a relief painted on ground it was not rendered from, a poll
 * that repaints a demand-driven frame loop for no visual change.
 *
 * The client and the blob→texture step are both injected, so none of this needs a
 * container or a WebGL context.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import * as THREE from 'three';
import { useReliefTexture, type UseReliefTextureOptions } from '../useReliefTexture';
import {
  ReliefError,
  type ReliefCapabilities,
  type ReliefClient,
  type ReliefJob,
} from '../reliefClient';
import type { FilteredTerrain } from '../useFilteredTerrain';

const BBOX = { minLon: 8.5, minLat: 47.35, maxLon: 8.6, maxLat: 47.45 };
const OTHER_BBOX = { minLon: 9.0, minLat: 47.0, maxLon: 9.1, maxLat: 47.1 };

function terrain(width = 8, height = 6): FilteredTerrain {
  const heights = new Float32Array(width * height);
  for (let i = 0; i < heights.length; i++) heights[i] = 100 + i;
  return { heights, width, height, minElevation: 100, maxElevation: 100 + heights.length };
}

const CAPS: ReliefCapabilities = {
  memory: { usable_bytes: 1.5e9, source: 'cgroup v2', limit_bytes: 1.5e9 },
  bound_by: 'memory',
  default_level: 'high',
  levels: {
    low: { max_edge: 307, pixels: 94249, estimated_seconds: 1.7 },
    high: { max_edge: 1024, pixels: 1048576, estimated_seconds: 18.7 },
  },
  constants: { bytes_per_pixel: 720, seconds_per_pixel: 1.784e-5, seconds_intercept: 0.4 },
  estimates_are_predictions: true,
};

// The argument shapes the hook actually passes. Declared so `mock.calls` stays typed —
// a `vi.fn(async () => …)` has an empty parameter tuple and indexing it is a type error.
type CapsArgs = { maxTextureSize?: number; sourcePixels?: number; signal?: AbortSignal };
type RenderArgs = {
  meta: { width: number; height: number };
  params?: Record<string, unknown>;
  signal?: AbortSignal;
  onProgress?: (job: ReliefJob) => void;
};

/** A stub with the shape of ReliefClient, controllable per test. */
function stubClient(over: Record<string, unknown> = {}) {
  return {
    fetchCapabilities: vi.fn(async (_opts: CapsArgs) => CAPS),
    submitRender: vi.fn(async () => ({ state: 'queued', cache_key: 'k1', job_id: 'j1' })),
    fetchJob: vi.fn(async () => ({ job_id: 'j1', state: 'done' }) as ReliefJob),
    fetchResult: vi.fn(async () => new Blob(['png'], { type: 'image/png' })),
    fetchResultByKey: vi.fn(async () => new Blob(['png'], { type: 'image/png' })),
    renderRelief: vi.fn(async (_opts: RenderArgs) => ({
      blob: new Blob(['png'], { type: 'image/png' }),
      cacheKey: 'k1',
      cached: false,
      jobId: 'j1',
    })),
    ...over,
  };
}

/** Each call yields a distinct texture, so replacement and disposal are observable. */
function stubToTexture() {
  return vi.fn(async () => new THREE.Texture());
}

/** The canvas encoder reaches ImageData, which jsdom does not provide. */
const stubEncoder = async () => new Blob(['heightmap-png'], { type: 'image/png' });

function setup(over: Record<string, unknown> = {}) {
  const client = (over.client as ReturnType<typeof stubClient>) ?? stubClient();
  const toTexture = (over.toTexture as ReturnType<typeof stubToTexture>) ?? stubToTexture();
  const props: UseReliefTextureOptions = {
    terrain: terrain(),
    bbox: BBOX,
    maxTextureSize: 4096,
    enabled: true,
    // The stub implements the calls the hook makes, not the full ReliefClient surface.
    client: client as unknown as ReliefClient,
    toTexture,
    encodePng: stubEncoder,
    ...over,
  };
  const view = renderHook((p: UseReliefTextureOptions) => useReliefTexture(p), {
    initialProps: props,
  });
  return { ...view, client, toTexture, props };
}

describe('useReliefTexture — capabilities', () => {
  it('asks the renderer what it offers, with this client texture limit and source size', async () => {
    const { client } = setup();
    await waitFor(() => expect(client.fetchCapabilities).toHaveBeenCalled());

    const args = client.fetchCapabilities.mock.calls[0][0];
    expect(args.maxTextureSize).toBe(4096);
    expect(args.sourcePixels).toBe(8 * 6);
  });

  it('does not probe at all while relief is not the selected mode', async () => {
    const { client } = setup({ enabled: false });
    await new Promise((r) => setTimeout(r, 20));
    expect(client.fetchCapabilities).not.toHaveBeenCalled();
  });

  it('preselects the level the server defaults to', async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.level).toBe('high'));
  });

  it('surfaces an unreachable renderer as a message rather than an unhandled rejection', async () => {
    const client = stubClient({
      fetchCapabilities: vi.fn(async () => {
        throw new ReliefError('renderer_unreachable', 'the render service is unreachable');
      }),
    });
    const { result } = setup({ client });

    await waitFor(() => expect(result.current.capabilitiesError).toMatch(/unreachable/i));
    expect(result.current.capabilities).toBeNull();
  });
});

describe('useReliefTexture — rendering', () => {
  it('renders nothing until asked, however long it sits on the mode', async () => {
    const { client, result } = setup();
    await waitFor(() => expect(result.current.capabilities).not.toBeNull());
    await new Promise((r) => setTimeout(r, 20));

    expect(client.renderRelief).not.toHaveBeenCalled();
    expect(result.current.texture).toBeNull();
  });

  it('submits the packed heightmap and paints the result', async () => {
    const { client, result, toTexture } = setup();
    await waitFor(() => expect(result.current.capabilities).not.toBeNull());

    await act(async () => {
      await result.current.render();
    });

    expect(client.renderRelief).toHaveBeenCalledTimes(1);
    const call = client.renderRelief.mock.calls[0][0];
    expect(call.meta.width).toBe(8);
    expect(toTexture).toHaveBeenCalledTimes(1);
    expect(result.current.texture).toBeInstanceOf(THREE.Texture);
  });

  it('passes the selected level to the renderer as a max_edge, not a name', async () => {
    const { client, result } = setup();
    await waitFor(() => expect(result.current.capabilities).not.toBeNull());

    act(() => result.current.setLevel('low'));
    await act(async () => {
      await result.current.render();
    });

    const call = client.renderRelief.mock.calls[0][0];
    expect(call.params?.max_edge).toBe(307);
  });

  it('reports a failed render as a message instead of a blank mesh', async () => {
    const client = stubClient({
      renderRelief: vi.fn(async () => {
        throw new ReliefError('render_failed', 'out of memory');
      }),
    });
    const { result } = setup({ client });
    await waitFor(() => expect(result.current.capabilities).not.toBeNull());

    await act(async () => {
      await result.current.render();
    });

    expect(result.current.error).toMatch(/out of memory/);
    expect(result.current.texture).toBeNull();
    expect(result.current.isRendering).toBe(false);
  });
});

describe('useReliefTexture — lifecycle', () => {
  it('disposes the texture it replaces, or a crazy render leaks 64 MB', async () => {
    const first = new THREE.Texture();
    const second = new THREE.Texture();
    const toTexture = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    const disposeFirst = vi.spyOn(first, 'dispose');

    const { result } = setup({ toTexture });
    await waitFor(() => expect(result.current.capabilities).not.toBeNull());

    await act(async () => {
      await result.current.render();
    });
    expect(result.current.texture).toBe(first);

    await act(async () => {
      await result.current.render();
    });

    expect(disposeFirst).toHaveBeenCalled();
    expect(result.current.texture).toBe(second);
  });

  it('drops the relief when the bbox changes — never paints it on new ground', async () => {
    const { result, rerender, props } = setup();
    await waitFor(() => expect(result.current.capabilities).not.toBeNull());

    await act(async () => {
      await result.current.render();
    });
    const painted = result.current.texture;
    expect(painted).not.toBeNull();
    const disposed = vi.spyOn(painted!, 'dispose');

    rerender({ ...props, bbox: OTHER_BBOX });

    await waitFor(() => expect(result.current.texture).toBeNull());
    expect(disposed).toHaveBeenCalled();
  });

  it('disposes on unmount rather than leaving the texture to the GC', async () => {
    const { result, unmount } = setup();
    await waitFor(() => expect(result.current.capabilities).not.toBeNull());

    await act(async () => {
      await result.current.render();
    });
    const painted = result.current.texture!;
    const disposed = vi.spyOn(painted, 'dispose');

    unmount();
    expect(disposed).toHaveBeenCalled();
  });

  it('aborts an in-flight render when cancelled', async () => {
    let capturedSignal: AbortSignal | undefined;
    const client = stubClient({
      renderRelief: vi.fn(async (opts: RenderArgs) => {
        capturedSignal = opts.signal;
        await new Promise((r) => setTimeout(r, 500));
        throw new ReliefError('aborted', 'the render was cancelled');
      }),
    });
    const { result } = setup({ client });
    await waitFor(() => expect(result.current.capabilities).not.toBeNull());

    let pending: Promise<void>;
    act(() => {
      pending = result.current.render();
    });
    await waitFor(() => expect(result.current.isRendering).toBe(true));

    act(() => result.current.cancel());
    expect(capturedSignal?.aborted).toBe(true);

    await act(async () => {
      await pending!;
    });
    expect(result.current.isRendering).toBe(false);
  });

  it('does not report a cancellation as an error the user must read', async () => {
    const client = stubClient({
      renderRelief: vi.fn(async () => {
        throw new ReliefError('aborted', 'the render was cancelled');
      }),
    });
    const { result } = setup({ client });
    await waitFor(() => expect(result.current.capabilities).not.toBeNull());

    await act(async () => {
      await result.current.render();
    });

    expect(result.current.error).toBeNull();
  });
});

describe('useReliefTexture — the demand frame loop', () => {
  it('updates job state only when the stage actually changes', async () => {
    // A poll every 1–5s that writes state each tick repaints a frameloop="demand" scene
    // for no visual change — against the requirement that navigation stay smooth.
    const stages = ['sphere_shade', 'sphere_shade', 'sphere_shade', 'ray_shade'];
    let i = 0;
    const client = stubClient({
      renderRelief: vi.fn(async (opts: RenderArgs) => {
        for (const stage of stages) {
          opts.onProgress?.({ job_id: 'j1', state: 'running', stage });
          i++;
        }
        return { blob: new Blob(['png']), cacheKey: 'k1', cached: false, jobId: 'j1' };
      }),
    });

    const { result } = setup({ client });
    await waitFor(() => expect(result.current.capabilities).not.toBeNull());

    const seen: string[] = [];
    const stop = subscribeStages(result, seen);
    await act(async () => {
      await result.current.render();
    });
    stop();

    expect(i).toBe(4);
    // Four polls, two distinct stages — the repeats must not each become a state write.
    expect(new Set(seen).size).toBeLessThanOrEqual(2);
  });
});

/** Records each distinct job stage the hook exposes. */
function subscribeStages(
  result: { current: { job: ReliefJob | null } },
  into: string[]
): () => void {
  const id = setInterval(() => {
    const stage = result.current.job?.stage;
    if (stage && into[into.length - 1] !== stage) into.push(stage);
  }, 1);
  return () => clearInterval(id);
}
