import type { LlmPart } from '../llm/adapter';
import type { PdfInspection } from './inspect';
import { rasterizePages } from './rasterize';

/**
 * Fallback input for models without native PDF support: page-tagged text,
 * plus PNG renders of pages whose text layer is missing or garbled (when the
 * model accepts images). Returns the pages that stayed unreadable.
 */
export async function buildTextParts(opts: {
  name: string;
  bytes: Uint8Array;
  inspection: PdfInspection;
  pageRange?: [number, number];
  images: boolean;
}): Promise<{ parts: LlmPart[]; unreadablePages: number[] }> {
  const [from, to] = opts.pageRange ?? [1, opts.inspection.pages];
  const bad = opts.inspection.textHealth.filter((h) => !h.healthy && h.page >= from && h.page <= to).map((h) => h.page);
  const rendered = opts.images ? await rasterizePages(opts.bytes, bad) : new Map<number, Uint8Array>();
  const parts: LlmPart[] = [
    { type: 'text', text: `Lecture file: ${opts.name} (pages ${from} to ${to}). Text extracted per page follows.` },
  ];
  const unreadablePages: number[] = [];
  for (let p = from; p <= to; p++) {
    const text = opts.inspection.pageText[p - 1] ?? '';
    const img = rendered.get(p);
    if (img) {
      parts.push({ type: 'text', text: `--- Page ${p} (image follows; text layer unusable) ---` });
      parts.push({ type: 'image', data: img, mediaType: 'image/png' });
    } else if (bad.includes(p)) {
      unreadablePages.push(p);
      parts.push({ type: 'text', text: `--- Page ${p} --- [no readable text on this page]\n${text.trim()}` });
    } else {
      parts.push({ type: 'text', text: `--- Page ${p} ---\n${text.trim()}` });
    }
  }
  return { parts, unreadablePages };
}
