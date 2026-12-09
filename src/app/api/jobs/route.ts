import { clientIp } from '@/server/guard/clientIp';
import { handleCreateJob } from '@/server/jobs/create';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return handleCreateJob(request, await clientIp());
}
