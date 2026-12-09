import { getDocumentProxy, renderPageAsImage } from 'unpdf';

/** Render selected pages to PNG (1.5x scale) for models without native PDF input. */
export async function rasterizePages(bytes: Uint8Array, pages: number[], scale = 1.5): Promise<Map<number, Uint8Array>> {
  const out = new Map<number, Uint8Array>();
  if (pages.length === 0) return out;
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  try {
    for (const p of pages) {
      const png = await renderPageAsImage(pdf, p, {
        canvasImport: () => import('@napi-rs/canvas'),
        scale,
        format: 'png',
      });
      out.set(p, png);
    }
  } finally {
    await pdf.loadingTask.destroy().catch(() => {});
  }
  return out;
}
