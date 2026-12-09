import { renderConfigFromSearchParams } from '@/lib/config';
import { apiError } from '@/server/http/errors';
import { getJob } from '@/server/jobs/store';
import { pdfFilename, renderCacheKey, renderPdf } from '@/server/render/pdf';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function GET(req: Request, ctx: RouteContext<'/api/jobs/[id]/pdf'>) {
  const { id } = await ctx.params;
  const job = getJob(id);
  if (!job) return apiError(404, 'not_found', 'This guide expired or the server restarted. Generate it again, or open a saved .json.');
  if (job.status !== 'done' || !job.guides) return apiError(409, 'not_ready', 'This study guide is not finished yet.');

  const sp = new URL(req.url).searchParams;
  const render = renderConfigFromSearchParams(sp);
  const guideIndex = Math.max(0, Math.min(job.guides.length - 1, Number(sp.get('guide') ?? 0) || 0));
  const guide = job.guides[guideIndex];
  const key = renderCacheKey(guideIndex, render);

  let pdf = job.pdfCache.get(key);
  if (!pdf) {
    try {
      pdf = await renderPdf(id, guideIndex, render);
    } catch (err) {
      console.error(`[pdf] render failed for ${id}`, err);
      return apiError(500, 'render_failed', 'The PDF could not be rendered. Try again in a moment.');
    }
    job.pdfCache.set(key, pdf);
    while (job.pdfCache.size > 3) job.pdfCache.delete(job.pdfCache.keys().next().value as string);
  }
  return new Response(Buffer.from(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${pdfFilename(guide.shortTitle)}"`,
      'Cache-Control': 'no-store',
    },
  });
}
