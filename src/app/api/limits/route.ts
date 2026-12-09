import { env } from '@/server/env';
import { clientIp } from '@/server/guard/clientIp';
import { rateCheck } from '@/server/guard/rateLimit';
import { spendRemaining } from '@/server/guard/spend';
import { activeJobForIp } from '@/server/jobs/create';

export const dynamic = 'force-dynamic';

export async function GET() {
  const e = env();
  const ip = await clientIp();
  const rate = rateCheck(`jobs:${ip}`, e.JOBS_PER_IP_PER_HOUR);
  return Response.json(
    {
      jobsRemainingThisHour: rate.remaining,
      spendRemainingTodayUsd: Math.round(spendRemaining() * 100) / 100,
      maxFiles: e.MAX_FILES,
      maxFileMb: e.MAX_FILE_MB,
      maxTotalMb: e.MAX_TOTAL_MB,
      maxPagesPerFile: e.MAX_PAGES_PER_FILE,
      activeJobId: activeJobForIp(ip)?.id ?? null,
      provider: e.LLM_PROVIDER,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
