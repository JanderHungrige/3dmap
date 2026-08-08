/**
 * Shared plumbing for the relief proxy routes (doc 29).
 *
 * The renderer listens only on the internal docker network, so the browser reaches it
 * through Next.js or not at all. These handlers forward and refuse; they never interpret.
 * Doc 27 already returns {error, message} with meaningful statuses and guarantees no
 * filesystem paths in them — rewriting any of that here would hide the guarantee rather
 * than enforce it.
 */
import { NextResponse } from 'next/server';

/**
 * Read once, at module load, and never from a request. No field of an incoming request
 * can influence the upstream host — that is the whole SSRF story for this proxy.
 */
export const RELIEF_SERVICE_URL = (
  process.env.RELIEF_SERVICE_URL ?? 'http://renderer:8000'
).replace(/\/+$/, '');

export const JOB_ID_PATTERN = /^[0-9a-f]{32}$/;
export const CACHE_KEY_PATTERN = /^[0-9a-f]{64}$/;

export function badRequest(code: string, message: string): NextResponse {
  return NextResponse.json({ error: code, message }, { status: 400 });
}

export function unreachable(): NextResponse {
  return NextResponse.json(
    { error: 'renderer_unreachable', message: 'the render service is unreachable' },
    { status: 503 }
  );
}

/**
 * Forward a JSON response, status and body unchanged.
 *
 * `cache: 'no-store'` is load-bearing, not hygiene. Next.js replaces global fetch with a
 * caching version, and a route handler polling an upstream GET will otherwise be served
 * its own first response forever. Measured: a job reached `done` in 6.8s and the proxy
 * still reported `running` five minutes later. Polling is the entire point of this API,
 * so every upstream read opts out explicitly.
 */
export async function forwardJson(path: string, init?: RequestInit): Promise<NextResponse> {
  let upstream: Response;
  try {
    upstream = await fetch(`${RELIEF_SERVICE_URL}${path}`, { ...init, cache: 'no-store' });
  } catch {
    return unreachable();
  }
  const body = await upstream.text();
  return new NextResponse(body, {
    status: upstream.status,
    headers: { 'content-type': upstream.headers.get('content-type') ?? 'application/json' },
  });
}

/**
 * Forward a binary response, preserving its Content-Type.
 *
 * An error from upstream is JSON, so the content type is copied rather than assumed —
 * the same mistake that shipped a PNG as application/json in doc 27, in reverse.
 */
export async function forwardBinary(path: string): Promise<NextResponse> {
  let upstream: Response;
  try {
    // no-store for the same reason as forwardJson: a result that was 409 once must not
    // stay 409 after the render finishes.
    upstream = await fetch(`${RELIEF_SERVICE_URL}${path}`, { cache: 'no-store' });
  } catch {
    return unreachable();
  }
  return new NextResponse(upstream.body, {
    status: upstream.status,
    headers: {
      'content-type': upstream.headers.get('content-type') ?? 'application/octet-stream',
      'cache-control': 'no-store',
    },
  });
}
