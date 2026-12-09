import { clientIp } from '@/server/guard/clientIp';
import { getOwner, setOwnerCookie } from '@/server/guard/owner';
import { handleCreateJob } from '@/server/jobs/create';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const owner = await getOwner();
  const res = await handleCreateJob(request, await clientIp(), owner.hash);
  if (owner.isNew && res.status === 202) await setOwnerCookie(owner.token);
  return res;
}
