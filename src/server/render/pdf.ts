import PQueue from 'p-queue';
import { renderConfigToSearchParams, type RenderConfig } from '@/lib/config';
import { env } from '../env';
import { getBrowser } from './browser';
import { mintPrintToken } from './token';

const RENDER_TIMEOUT_MS = 60_000;

const g = globalThis as unknown as { __studysweetRenderQueue?: PQueue };
const renderQueue = (g.__studysweetRenderQueue ??= new PQueue({ concurrency: 2 }));

const MAX_WAITING_RENDERS = 8;

export class RenderError extends Error {}
export class RenderBusyError extends Error {}

const gi = globalThis as unknown as { __studysweetInflight?: Map<string, Promise<Uint8Array>> };
const inflight = (gi.__studysweetInflight ??= new Map());

/**
 * Print /print/:docId with headless Chromium and return the PDF bytes.
 * Identical concurrent requests share one render; the wait queue is capped.
 */
export function renderPdf(docId: string, guideIndex: number, render: RenderConfig): Promise<Uint8Array> {
  const key = `${docId}|${renderCacheKey(guideIndex, render)}`;
  const existing = inflight.get(key);
  if (existing) return existing;
  if (renderQueue.size >= MAX_WAITING_RENDERS) {
    return Promise.reject(new RenderBusyError('Too many PDFs are rendering right now. Try again in a moment.'));
  }
  const p = doRender(docId, guideIndex, render).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

async function doRender(docId: string, guideIndex: number, render: RenderConfig): Promise<Uint8Array> {
  return renderQueue.add(async () => {
    const browser = await getBrowser();
    const context = await browser.newContext();
    try {
      const origin = `http://127.0.0.1:${env().PORT}`;
      // Defense in depth: the print page may only load from our own origin
      // (no requests to other hosts, even if guide text were to inject CSS).
      await context.route('**/*', (route) => {
        const url = route.request().url();
        if (url.startsWith(`${origin}/`) || url.startsWith('data:')) return route.continue();
        return route.abort();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(RENDER_TIMEOUT_MS);
      const qs = renderConfigToSearchParams(render);
      qs.set('guide', String(guideIndex));
      qs.set('token', mintPrintToken(docId));
      const url = `${origin}/print/${encodeURIComponent(docId)}?${qs}`;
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
