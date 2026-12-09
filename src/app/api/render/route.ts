import { z } from 'zod';
import { RenderConfigSchema } from '@/lib/config';
import { GuideBundleSchema, GuideSchema } from '@/lib/guide-schema';
import { clientIp } from '@/server/guard/clientIp';
import { rateCheck, rateHit } from '@/server/guard/rateLimit';
import { apiError, minutesText } from '@/server/http/errors';
import { dropRenderDoc, putRenderDoc } from '@/server/render/docs';
import { pdfFilename, RenderBusyError, renderPdf } from '@/server/render/pdf';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const BodySchema = z.object({
  guide: GuideSchema.optional(),
  bundle: GuideBundleSchema.optional(),
  guideIndex: z.number().int().min(0).default(0),
  render: RenderConfigSchema.prefault({}),
});

const RENDERS_PER_IP_PER_HOUR = 30;
const MAX_BODY_BYTES = 5 * 1024 * 1024;

/** Re-render a saved guide (.json) to PDF. No LLM, no spend; rate-limited. */
export async function POST(req: Request) {
  const ip = await clientIp();
  const rate = rateCheck(`render:${ip}`, RENDERS_PER_IP_PER_HOUR);
  if (!rate.allowed) {
    return apiError(429, 'rate_limited', `Too many PDF renders. Try again in ${minutesText(rate.retryAfterMs)}.`);
  }
  const tooLarge = () => apiError(413, 'too_large', 'That guide file is too large.');
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return tooLarge();
  const text = await readCapped(req, MAX_BODY_BYTES);
  if (text === null) return tooLarge();
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return apiError(400, 'invalid', 'The request body is not valid JSON.');
  }
  const parsed = BodySchema.safeParse(json);
  if (!parsed.success) return apiError(400, 'invalid', 'That does not look like a study guide saved from this app.');
  const guides = parsed.data.bundle?.guides ?? (parsed.data.guide ? [parsed.data.guide] : []);
  if (guides.length === 0) return apiError(400, 'invalid', 'No guide in the request.');
  const guideIndex = Math.min(parsed.data.guideIndex, guides.length - 1);

  rateHit(`render:${ip}`);
  const docId = putRenderDoc(guides);
  try {
    const pdf = await renderPdf(docId, guideIndex, parsed.data.render);
    return new Response(Buffer.from(pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${pdfFilename(guides[guideIndex].shortTitle)}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    if (err instanceof RenderBusyError) return apiError(503, 'busy', err.message);
    console.error('[render] failed', err);
    return apiError(500, 'render_failed', 'The PDF could not be rendered. Try again in a moment.');
  } finally {
    dropRenderDoc(docId);
  }
}

/** Read a request body as text, giving up (null) once it exceeds `max` bytes. */
async function readCapped(req: Request, max: number): Promise<string | null> {
  if (!req.body) return '';
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}
