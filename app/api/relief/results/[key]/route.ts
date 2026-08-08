import { badRequest, forwardBinary, CACHE_KEY_PATTERN } from '@/lib/reliefProxy';

export const dynamic = 'force-dynamic';

/** The collection path for a cache hit, which never had a job to poll. */
export async function GET(_request: Request, { params }: { params: { key: string } }) {
  if (!CACHE_KEY_PATTERN.test(params.key)) {
    return badRequest('invalid_cache_key', 'a cache key is 64 hexadecimal characters');
  }
  return forwardBinary(`/results/${params.key}`);
}
