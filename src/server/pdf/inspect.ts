import { extractText, getDocumentProxy } from 'unpdf';

export type PageHealth = { page: number; chars: number; healthy: boolean };

export type PdfInspection = {
  pages: number;
  /** Per-page text-layer health (used by the text fallback and source notes). */
  textHealth: PageHealth[];
  pageText: string[];
};

export class PdfInputError extends Error {
  constructor(
    readonly code: 'not_pdf' | 'encrypted' | 'unreadable' | 'too_many_pages',
    message: string,
  ) {
    super(message);
    this.name = 'PdfInputError';
  }
}

/** True if the bytes start with a PDF header (allowing a little leading junk). */
export function hasPdfMagic(bytes: Uint8Array): boolean {
  const head = Buffer.from(bytes.subarray(0, 1024)).toString('latin1');
  return head.includes('%PDF-');
}

/** A page's text layer is unhealthy if it is (nearly) empty or mostly garbage. */
export function isHealthyText(text: string): boolean {
  const t = text.replace(/\s+/g, '');
  if (t.length < 40) return false;
  const bad = (t.match(/[\uFFFD\u0000-\u0008\u000E-\u001F]/g) ?? []).length;
  // Broken font encodings often decode as private-use code points.
  const pua = (t.match(/[\uE000-\uF8FF]/g) ?? []).length;
  return (bad + pua) / t.length < 0.2;
}

export async function inspectPdf(name: string, bytes: Uint8Array, maxPages = Infinity): Promise<PdfInspection> {
  if (!hasPdfMagic(bytes)) {
    throw new PdfInputError('not_pdf', `"${name}" is not a PDF file.`);
  }
  let pdf;
  try {
    // pdf.js takes ownership of the buffer, so hand it a copy.
    pdf = await getDocumentProxy(new Uint8Array(bytes));
  } catch (err) {
    const n = (err as { name?: string })?.name;
    if (n === 'PasswordException') {
      throw new PdfInputError('encrypted', `"${name}" is password-protected. Remove the password and upload it again.`);
    }
    throw new PdfInputError('unreadable', `"${name}" could not be opened as a PDF. It may be damaged.`);
  }
  try {
    // Check the page count before extracting text from every page.
    if (pdf.numPages > maxPages) {
      throw new PdfInputError(
        'too_many_pages',
        `"${name}" has ${pdf.numPages} pages; the limit is ${maxPages} pages per file. Split it and upload the parts.`,
      );
    }
    const { totalPages, text } = await extractText(pdf, { mergePages: false });
    const pageText = text as string[];
    return {
      pages: totalPages,
      pageText,
      textHealth: pageText.map((t, i) => ({ page: i + 1, chars: t.trim().length, healthy: isHealthyText(t) })),
    };
  } finally {
    await pdf.loadingTask.destroy().catch(() => {});
  }
}
