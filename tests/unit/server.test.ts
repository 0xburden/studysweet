import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { DEFAULT_GENERATION_CONFIG, GenerationConfigSchema, renderConfigFromSearchParams } from '@/lib/config';
import { loadEnv, resetEnvCache } from '@/server/env';
import { refreshPricing, resetPricing } from '@/server/pricing';
import { clientIpFrom } from '@/server/guard/clientIp';
import { rateCheck, rateHit, resetRateLimits } from '@/server/guard/rateLimit';
import { hasPdfMagic, inspectPdf, isHealthyText, PdfInputError } from '@/server/pdf/inspect';
import { chunkRanges, splitPdf } from '@/server/pdf/split';
import { compactPages, nativeChunkCount } from '@/server/pipeline/generateLecture';
import { creditFromLecturer } from '@/server/pipeline/assemble';
import { pdfFilename } from '@/server/render/pdf';
import { mintPrintToken, verifyPrintToken } from '@/server/render/token';
import { cssString } from '@/app/print/[id]/printCss';

describe('config', () => {
  it('applies nested defaults', () => {
    expect(DEFAULT_GENERATION_CONFIG.sections.keyTables).toBe(true);
    expect(DEFAULT_GENERATION_CONFIG.mcqsPerLecture).toBe(15);
    expect(GenerationConfigSchema.parse({ sections: { pearls: false } }).sections).toMatchObject({ pearls: false, cases: true });
  });
  it('parses render config from query strings', () => {
    expect(renderConfigFromSearchParams(new URLSearchParams('theme=dark&mcqColumns=1&includeAnswerKey=false'))).toEqual({
      theme: 'dark',
      density: 'compact',
      includeAnswerKey: false,
      mcqColumns: 1,
    });
    expect(renderConfigFromSearchParams(new URLSearchParams('theme=neon')).theme).toBe('pink');
  });
});

describe('env', () => {
  afterEach(() => resetEnvCache());
  it('accepts a mock config with defaults', () => {
    const e = loadEnv({ LLM_PROVIDER: 'mock' } as unknown as NodeJS.ProcessEnv);
    expect(e.DAILY_SPEND_CAP_USD).toBe(10);
    expect(e.RENDER_SECRET.length).toBeGreaterThan(10);
  });
  it('needs only an API key for Anthropic (model, prices, secret have defaults)', () => {
    expect(() => loadEnv({ LLM_PROVIDER: 'anthropic', NODE_ENV: 'production' } as unknown as NodeJS.ProcessEnv)).toThrow(
      /ANTHROPIC_API_KEY/,
    );
    const e = loadEnv({ ANTHROPIC_API_KEY: 'k', NODE_ENV: 'production' } as unknown as NodeJS.ProcessEnv);
    expect(e.LLM_PROVIDER).toBe('anthropic');
    expect(e.LLM_MODEL).toBe('claude-sonnet-5-5');
    expect(e.RENDER_SECRET.length).toBeGreaterThan(10);
  });
  it('fails fast with readable messages', () => {
    expect(() => loadEnv({ LLM_PROVIDER: 'openai', PRICE_INPUT_PER_MTOK: '1' } as unknown as NodeJS.ProcessEnv)).toThrow(
      /OPENAI_API_KEY[\s\S]*LLM_MODEL[\s\S]*PRICE_OUTPUT_PER_MTOK|OPENAI_API_KEY[\s\S]*LLM_MODEL[\s\S]*both/,
    );
  });
});

describe('rate limit', () => {
  beforeEach(() => resetRateLimits());
  it('allows N per window then blocks', () => {
    const now = 1_000_000;
    for (let i = 0; i < 4; i++) {
      expect(rateCheck('ip', 4, { now }).allowed).toBe(true);
      rateHit('ip', now);
    }
    const r = rateCheck('ip', 4, { now: now + 1000 });
    expect(r.allowed).toBe(false);
    expect(r.retryAfterMs).toBe(60 * 60 * 1000 - 1000);
    expect(rateCheck('ip', 4, { now: now + 60 * 60 * 1000 + 1 }).allowed).toBe(true);
  });
  it('reads the client IP from X-Forwarded-For only when trusted', () => {
    const h = new Headers({ 'x-forwarded-for': '1.2.3.4, 10.0.0.1' });
    // Read from the right: Traefik (1 hop) appended 10.0.0.1, the address it saw.
    expect(clientIpFrom(h, true, 1)).toBe('10.0.0.1');
    expect(clientIpFrom(h, true, 2)).toBe('1.2.3.4');
    expect(clientIpFrom(new Headers({ 'x-forwarded-for': '5.6.7.8' }), true, 1)).toBe('5.6.7.8');
    expect(clientIpFrom(h, false)).toBe('local');
  });
});

describe('print token', () => {
  beforeEach(() => vi.stubEnv('LLM_PROVIDER', 'mock'));
  afterEach(() => {
    vi.unstubAllEnvs();
    resetEnvCache();
  });
  it('verifies, rejects tampering and expiry', () => {
    const t = mintPrintToken('job1', 1000);
    expect(verifyPrintToken('job1', t, 2000)).toBe(true);
    expect(verifyPrintToken('job2', t, 2000)).toBe(false);
    expect(verifyPrintToken('job1', t, 1000 + 3 * 60 * 1000)).toBe(false);
    expect(verifyPrintToken('job1', `${t}x`, 2000)).toBe(false);
    expect(verifyPrintToken('job1', undefined)).toBe(false);
  });
});

describe('pdf helpers', () => {
  async function makePdf(pages: number) {
    const doc = await PDFDocument.create();
    for (let i = 0; i < pages; i++) doc.addPage().drawText(`Page ${i + 1} has some reasonably long text on it for health checks`);
    return doc.save();
  }
  it('detects PDF magic bytes', async () => {
    expect(hasPdfMagic(await makePdf(1))).toBe(true);
    expect(hasPdfMagic(new TextEncoder().encode('hello'))).toBe(false);
  });
  it('rejects non-PDFs', async () => {
    await expect(inspectPdf('x.pdf', new TextEncoder().encode('not a pdf'))).rejects.toBeInstanceOf(PdfInputError);
  });
  it('inspects pages and text health', async () => {
    const info = await inspectPdf('t.pdf', await makePdf(3));
    expect(info.pages).toBe(3);
    expect(info.textHealth.every((h) => h.healthy)).toBe(true);
  });
  it('splits long decks into balanced chunks', async () => {
    expect(chunkRanges(103, 50)).toEqual([[1, 35], [36, 70], [71, 103]]);
    expect(chunkRanges(40, 50)).toEqual([[1, 40]]);
    const chunks = await splitPdf(await makePdf(103), 35);
    expect(chunks.map((c) => [c.firstPage, c.lastPage])).toEqual([[1, 35], [36, 70], [71, 103]]);
    const last = await PDFDocument.load(chunks[2].data);
    expect(last.getPageCount()).toBe(33);
  });
  it('flags empty or garbled text', () => {
    expect(isHealthyText('')).toBe(false);
    expect(isHealthyText('\uFFFD'.repeat(60))).toBe(false);
    expect(isHealthyText('Chronic kidney disease staging uses creatinine and SDMA values.')).toBe(true);
  });
  it('compacts page lists', () => expect(compactPages([5, 1, 2, 3, 9])).toBe('1–3, 5, 9'));
  it('chunks native PDFs by page count and by size', () => {
    const MB = 1024 * 1024;
    expect(nativeChunkCount(40, 5 * MB, 100)).toBe(1);
    expect(nativeChunkCount(103, 5 * MB, 100)).toBe(3);
    expect(nativeChunkCount(80, 40 * MB, 100)).toBe(2);
    expect(nativeChunkCount(2, 200 * MB, 100)).toBe(2);
    expect(nativeChunkCount(200, 30 * MB, 100)).toBe(4);
    expect(chunkRanges(200, 50)).toEqual([[1, 50], [51, 100], [101, 150], [151, 200]]);
  });
  it('rejects decks over the page limit before extracting text', async () => {
    await expect(inspectPdf('big.pdf', await makePdf(5), 3)).rejects.toMatchObject({ code: 'too_many_pages' });
  });
});

describe('misc', () => {
  it('sanitizes download filenames', () => {
    expect(pdfFilename('CKD, Proteinuria: "HTN"/<x>')).toBe('CKD Proteinuria HTN x Study Guide.pdf');
    expect(pdfFilename('Hepatotoxins Study Guide')).toBe('Hepatotoxins Study Guide.pdf');
  });
  it('escapes CSS strings (no style breakout, no string termination)', () => {
    const s = cssString('a "b" \\ </style><script>');
    expect(s).not.toContain('</style>');
    expect(s.startsWith('"') && s.endsWith('"')).toBe(true);
    const ff = cssString('x\f;}} html{background:url(http://10.0.0.5/)}\n\r');
    expect(ff).not.toMatch(/[\u0000-\u001f]/);
    expect(ff.slice(1, -1)).not.toMatch(/(^|[^\\])"/);
  });
  it('derives a footer credit from the lecturer', () => {
    expect(creditFromLecturer('Laura Rayhel, DVM, MS, DACVIM (SAIM)')).toBe('Dr. Rayhel');
    expect(creditFromLecturer(null)).toBe('the');
  });
});

describe('text fallback', () => {
  it('sends healthy pages as text and rasterizes unreadable pages', async () => {
    const { buildTextParts } = await import('@/server/pdf/extractText');
    const doc = await PDFDocument.create();
    doc.addPage().drawText('Hypertension staging: SBP below 140 is minimal risk; 140 to 159 low; 160 to 179 moderate.');
    doc.addPage(); // blank page: no text layer
    const bytes = await doc.save();
    const inspection = await inspectPdf('t.pdf', bytes);
    expect(inspection.textHealth.map((h) => h.healthy)).toEqual([true, false]);
    const withImages = await buildTextParts({ name: 't.pdf', bytes, inspection, images: true });
    const img = withImages.parts.find((p) => p.type === 'image');
    expect(img && img.type === 'image' && Buffer.from(img.data.subarray(1, 4)).toString()).toBe('PNG');
    expect(withImages.unreadablePages).toEqual([]);
    const textOnly = await buildTextParts({ name: 't.pdf', bytes, inspection, images: false });
    expect(textOnly.unreadablePages).toEqual([2]);
  });
});

describe('spend', () => {
  beforeEach(async () => {
    vi.stubEnv('LLM_PROVIDER', 'mock');
    vi.stubEnv('PRICE_INPUT_PER_MTOK', '3');
    vi.stubEnv('PRICE_OUTPUT_PER_MTOK', '15');
    vi.stubEnv('DAILY_SPEND_CAP_USD', '10');
    resetEnvCache();
    resetPricing();
    await refreshPricing();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    resetEnvCache();
  });
  it('prices cache reads and writes separately', async () => {
    const { costOf } = await import('@/server/guard/spend');
    expect(costOf({ inputTokens: 1_000_000, outputTokens: 0 })).toBeCloseTo(3);
    expect(costOf({ inputTokens: 1_000_000, outputTokens: 0, cacheWriteTokens: 1_000_000 })).toBeCloseTo(3.75);
    expect(costOf({ inputTokens: 1_000_000, outputTokens: 0, cachedInputTokens: 1_000_000 })).toBeCloseTo(0.3);
    expect(costOf({ inputTokens: 0, outputTokens: 1_000_000 })).toBeCloseTo(15);
  });
  it('reservations reduce the remaining budget until released', async () => {
    const { reserveSpend, releaseSpend, spendRemaining, recordSpend } = await import('@/server/guard/spend');
    const before = spendRemaining();
    reserveSpend('j1', 4);
    expect(spendRemaining()).toBeCloseTo(before - 4);
    recordSpend(1, 'j1'); // spending draws down the reservation, no double count
    expect(spendRemaining()).toBeCloseTo(before - 4);
    releaseSpend('j1');
    expect(spendRemaining()).toBeCloseTo(before - 1);
  });
});
