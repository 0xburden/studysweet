import { allJobs } from '@/server/jobs/store';
import { pricingStatus } from '@/server/pricing';
import { browserStatus } from '@/server/render/browser';

export const dynamic = 'force-dynamic';

export async function GET() {
  return Response.json({ ok: true, chromium: browserStatus(), jobs: allJobs().length, pricing: pricingStatus().status });
}
