import { badRequest, forwardBinary, JOB_ID_PATTERN } from '@/lib/reliefProxy';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  if (!JOB_ID_PATTERN.test(params.id)) {
    return badRequest('invalid_job_id', 'a job id is 32 hexadecimal characters');
  }
  return forwardBinary(`/jobs/${params.id}/result`);
}
