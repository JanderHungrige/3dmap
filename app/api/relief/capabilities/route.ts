import { NextRequest } from 'next/server';
import { forwardJson } from '@/lib/reliefProxy';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  // The client's WebGL limit and its heightmap size; doc 27 clamps both on arrival.
  const query = request.nextUrl.searchParams.toString();
  return forwardJson(`/capabilities${query ? `?${query}` : ''}`);
}
