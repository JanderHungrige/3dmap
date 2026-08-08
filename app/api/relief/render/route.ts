import { NextRequest, NextResponse } from 'next/server';
import { RELIEF_SERVICE_URL, unreachable } from '@/lib/reliefProxy';

export const dynamic = 'force-dynamic';

const MAX_UPLOAD_BYTES = Number(process.env.RELIEF_MAX_UPLOAD_BYTES ?? 64 * 1024 * 1024);

export async function POST(request: NextRequest) {
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > MAX_UPLOAD_BYTES) {
    return NextResponse.json(
      { error: 'upload_too_large', message: `the limit is ${MAX_UPLOAD_BYTES} bytes` },
      { status: 413 }
    );
  }

  // Re-send the parsed FormData rather than piping the raw stream: undici will not
  // duplex an unbuffered body, and the parts are small enough that buffering is honest.
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json(
      { error: 'invalid_request', message: 'expected multipart/form-data' },
      { status: 400 }
    );
  }

  let upstream: Response;
  try {
    upstream = await fetch(`${RELIEF_SERVICE_URL}/render`, { method: 'POST', body: form });
  } catch {
    return unreachable();
  }
  const body = await upstream.text();
  return new NextResponse(body, {
    status: upstream.status,
    headers: { 'content-type': upstream.headers.get('content-type') ?? 'application/json' },
  });
}
