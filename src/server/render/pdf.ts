import PQueue from 'p-queue';
import { renderConfigToSearchParams, type RenderConfig } from '@/lib/config';
import { env } from '../env';
import { getBrowser } from './browser';
import { mintPrintToken } from './token';

const RENDER_TIMEOUT_MS = 60_000;

const g = globalThis as unknown as { __studysweetRenderQueue?: PQueue };
const renderQueue = (g.__studysweetRenderQueue ??= new PQueue({ concurrency: 2 }));

export class RenderError extends Error {}

/** Print /print/:docId with headless Chromium and return the PDF bytes. */
export async function renderPdf(docId: string, guideIndex: number, render: RenderConfig): Promise<Uint8Array> {
  return renderQueue.add(async () => {
    const browser = await getBrowser();
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(RENDER_TIMEOUT_MS);
      const qs = renderConfigToSearchParams(render);
      qs.set('guide', String(guideIndex));
      qs.set('token', mintPrintToken(docId));
      const url = `http://127.0.0.1:${env().PORT}/print/${encodeURIComponent(docId)}?${qs}`;
      const res = await page.goto(url, { waitUntil: 'networkidle', timeout: RENDER_TIMEOUT_MS });
      if (!res || !res.ok()) throw new RenderError(`print page returned ${res?.status() ?? 'no response'}`);
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await page.emulateMedia({ media: 'print' });
      const pdf = await page.pdf({
        format: 'Letter',
        printBackground: true,
        preferCSSPageSize: true,
      });
      return new Uint8Array(pdf);
    } finally {
      await context.close().catch(() => {});
    }
  }) as Promise<Uint8Array>;
}

/** Download filename: letters, digits, spaces, ".", "_", "-" only. */
export function pdfFilename(title: string): string {
  const base = title
    .replace(/[^A-Za-z0-9 ._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return `${base || 'Study Guide'}${/study guide$/i.test(base) ? '' : ' Study Guide'}.pdf`;
}

export function renderCacheKey(guideIndex: number, r: RenderConfig): string {
  return `${guideIndex}|${r.theme}|${r.density}|${r.includeAnswerKey}|${r.mcqColumns}`;
}
