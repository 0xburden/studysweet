import { apiError } from '@/server/http/errors';
import { cancelJob, queuePosition } from '@/server/jobs/queue';
import { getJob, toView } from '@/server/jobs/store';
import { isTerminal } from '@/server/jobs/types';

export const dynamic = 'force-dynamic';

const NOT_FOUND = 'This guide expired or the server restarted. Generate it again, or open a saved .json.';

export async function GET(_req: Request, ctx: RouteContext<'/api/jobs/[id]'>) {
  const { id } = await ctx.params;
  const job = getJob(id);
  if (!job) return apiError(404, 'not_found', NOT_FOUND);
  return Response.json(toView(job, queuePosition(id)), { headers: { 'Cache-Control': 'no-store' } });
}

export async function DELETE(_req: Request, ctx: RouteContext<'/api/jobs/[id]'>) {
  const { id } = await ctx.params;
  const job = getJob(id);
  if (!job) return apiError(404, 'not_found', NOT_FOUND);
  if (!isTerminal(job.status)) cancelJob(job);
  return new Response(null, { status: 204 });
}
