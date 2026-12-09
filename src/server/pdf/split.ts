import { PDFDocument } from 'pdf-lib';

export type PdfChunk = { data: Uint8Array; firstPage: number; lastPage: number };

/** Split a PDF into page ranges of at most `chunkSize` pages (1-based, inclusive). */
export async function splitPdf(bytes: Uint8Array, chunkSize: number): Promise<PdfChunk[]> {
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const total = src.getPageCount();
  const chunks: PdfChunk[] = [];
  for (let start = 0; start < total; start += chunkSize) {
    const end = Math.min(start + chunkSize, total);
    const out = await PDFDocument.create();
    const pages = await out.copyPages(
      src,
      Array.from({ length: end - start }, (_, i) => start + i),
    );
    pages.forEach((p) => out.addPage(p));
    chunks.push({ data: await out.save(), firstPage: start + 1, lastPage: end });
  }
  return chunks;
}

/** Page ranges for chunking, balanced so chunks are similar in size. */
export function chunkRanges(totalPages: number, maxPerChunk: number): Array<[number, number]> {
  const n = Math.ceil(totalPages / maxPerChunk);
  const size = Math.ceil(totalPages / n);
  const out: Array<[number, number]> = [];
  for (let s = 1; s <= totalPages; s += size) out.push([s, Math.min(s + size - 1, totalPages)]);
  return out;
}
