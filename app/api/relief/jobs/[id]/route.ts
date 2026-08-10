import { badRequest, forwardJson, JOB_ID_PATTERN } from '@/lib/reliefProxy';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  // Validated here as well as upstream, so a traversal attempt never leaves this process.
  if (!JOB_ID_PATTERN.test(params.id)) {
    return badRequest('invalid_job_id', 'a job id is 32 hexadecimal characters');
  }
  return forwardJson(`/jobs/${params.id}`);
}
