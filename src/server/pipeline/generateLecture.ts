import { DEPTH_PRESETS, type GenerationConfig } from '@/lib/config';
import { LectureDraftSchema, VerifyResultSchema, type LectureDraft, type NoteDraft } from '@/lib/guide-schema';
import type { LlmAdapter, LlmPart } from '../llm/adapter';
import { pdfInputMode } from '../llm';
import { buildTextParts } from '../pdf/extractText';
import { chunkRanges, splitPdf } from '../pdf/split';
import type { JobFile } from '../jobs/types';
import { chunkPrompt, lecturePrompt, mergePrompt, systemPrompt, verifyPrompt } from '../prompts';
import { callLlm, type UsageSink } from './llmCall';
import { applyPatches } from './patch';
import { SpendCapError } from '../guard/spend';

/** Pages per chunk when a deck exceeds the provider's per-request page limit. */
export const CHUNK_PAGES = 50;
/** Max PDF bytes per request (base64 adds ~37%; Anthropic's request limit is ~32 MB). */
export const MAX_PDF_BYTES_PER_CALL = 22 * 1024 * 1024;

/** How many chunks a native-PDF deck needs, by page count and by size. */
export function nativeChunkCount(pages: number, bytes: number, maxPages: number): number {
  const byPages = pages > maxPages ? Math.ceil(pages / CHUNK_PAGES) : 1;
  const bySize = Math.ceil(bytes / MAX_PDF_BYTES_PER_CALL);
  return Math.min(pages, Math.max(byPages, bySize));
}

/** One slice of source material: the doc parts sent to the model (cache-friendly prefix). */
type Source = { parts: LlmPart[]; cacheKey: string; range: [number, number] };

async function buildSources(
  adapter: LlmAdapter,
  file: JobFile,
  cacheKeyBase: string,
): Promise<{ sources: Source[]; extraNotes: NoteDraft[] }> {
  const mode = pdfInputMode(adapter);
  const total = file.pages;
  const extraNotes: NoteDraft[] = [];

  if (mode === 'native') {
    const n = nativeChunkCount(total, file.bytes.length, adapter.capabilities.maxPdfPagesPerCall);
    if (n === 1) {
      return {
        sources: [{ parts: [{ type: 'pdf', data: file.bytes, name: file.name }], cacheKey: `${cacheKeyBase}:0`, range: [1, total] }],
        extraNotes,
      };
    }
    const chunks = await splitPdf(file.bytes, Math.ceil(total / n));
    return {
      sources: chunks.map((c, i) => ({
        parts: [{ type: 'pdf' as const, data: c.data, name: `${file.name} (pages ${c.firstPage}-${c.lastPage})` }],
        cacheKey: `${cacheKeyBase}:${i}`,
        range: [c.firstPage, c.lastPage] as [number, number],
      })),
      extraNotes,
    };
  }

  const ranges: Array<[number, number]> =
    total > adapter.capabilities.maxPdfPagesPerCall ? chunkRanges(total, CHUNK_PAGES) : [[1, total]];
  const sources: Source[] = [];
  const unreadable: number[] = [];
  for (const [i, range] of ranges.entries()) {
    const { parts, unreadablePages } = await buildTextParts({
      name: file.name,
      bytes: file.bytes,
      inspection: file.inspection,
      pageRange: range,
      images: mode === 'text+images',
    });
    unreadable.push(...unreadablePages);
    sources.push({ parts, cacheKey: `${cacheKeyBase}:${i}`, range });
  }
  if (unreadable.length) {
    extraNotes.push({
      type: 'unreadable',
      text: `Page${unreadable.length > 1 ? 's' : ''} ${compactPages(unreadable)} of "${file.name}" had no readable text and could not be sent as images; their content is not in this guide.`,
    });
  }
  return { sources, extraNotes };
}

export function compactPages(pages: number[]): string {
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i];
    while (sorted[i + 1] === sorted[i] + 1) i++;
    out.push(start === sorted[i] ? `${start}` : `${start}–${sorted[i]}`);
  }
  return out.join(', ');
}

export type LectureRunHooks = {
  onStage: (stage: 'generating' | 'verifying') => void;
  onUsage: UsageSink;
  /** Throws if the job must stop (spend cap, cancel). Called between LLM calls. */
  checkpoint: () => void;
};

/** GENERATE (+ chunk/merge for long decks) then optional VERIFY + patch for one lecture. */
export async function runLecture(opts: {
  adapter: LlmAdapter;
  cfg: GenerationConfig;
  file: JobFile;
  lectureIndex: number;
  lectureCount: number;
  cacheKeyBase: string;
  verifyModel?: string;
  signal: AbortSignal;
  hooks: LectureRunHooks;
}): Promise<LectureDraft> {
  const { adapter, cfg, file, hooks, signal } = opts;
  const system = systemPrompt(cfg);
  const maxOutputTokens = DEPTH_PRESETS[cfg.depth].maxOutputTokens;
  const meta = { lectureIndex: opts.lectureIndex, lectureCount: opts.lectureCount };
  hooks.onStage('generating');
  const { sources, extraNotes } = await buildSources(adapter, file, opts.cacheKeyBase);

  let draft: LectureDraft;
  if (sources.length === 1) {
    draft = await callLlm(
      adapter,
      {
        task: 'lecture',
        meta,
        system,
        parts: [...sources[0].parts, { type: 'text', text: lecturePrompt(cfg) }],
        schema: LectureDraftSchema,
        maxOutputTokens,
        signal,
        cacheKey: sources[0].cacheKey,
      },
      hooks.onUsage,
    );
  } else {
    const perPart = Math.max(3, Math.ceil((cfg.mcqsPerLecture * 1.3) / sources.length));
    // Chunks are independent: run up to 2 at a time.
    const parts: LectureDraft[] = new Array(sources.length);
    let nextChunk = 0;
    const worker = async () => {
      while (nextChunk < sources.length) {
        const i = nextChunk++;
        const src = sources[i];
        hooks.checkpoint();
        parts[i] = await callLlm(
          adapter,
          {
            task: 'lectureChunk',
            meta,
            system,
            parts: [
              ...src.parts,
              {
                type: 'text',
                text:
                  lecturePrompt({ ...cfg, mcqsPerLecture: perPart }) +
                  '\n\n' +
                  chunkPrompt({
                    firstPage: src.range[0],
                    lastPage: src.range[1],
                    totalPages: file.pages,
                    fileName: file.name,
                    partIndex: i + 1,
                    partCount: sources.length,
                    mcqCount: perPart,
                  }),
              },
            ],
            schema: LectureDraftSchema,
            maxOutputTokens,
            signal,
            cacheKey: src.cacheKey,
          },
          hooks.onUsage,
        );
      }
    };
    await Promise.all([worker(), worker()]);
    hooks.checkpoint();
    draft = await callLlm(
      adapter,
      {
        task: 'merge',
        meta,
        system,
        parts: [
          {
            type: 'text',
            text: mergePrompt({
              partCount: parts.length,
              fileName: file.name,
              totalPages: file.pages,
              mcqCount: cfg.mcqsPerLecture,
              partsJson: JSON.stringify(parts),
            }),
          },
        ],
        schema: LectureDraftSchema,
        maxOutputTokens,
        signal,
      },
      hooks.onUsage,
    );
  }
  draft = { ...draft, notes: [...draft.notes, ...extraNotes] };

  if (cfg.verifyPass) {
    try {
      hooks.checkpoint();
    } catch (err) {
      // Budget ran out after generating: keep the (paid-for) section unverified.
      if (!(err instanceof SpendCapError)) throw err;
      return {
        ...draft,
        notes: [...draft.notes, { type: 'unreadable', text: 'The verify pass was skipped (daily budget reached); double-check numbers against the slides.' }],
      };
    }
    hooks.onStage('verifying');
    // One verify call per source slice; each reuses that slice's cached prefix.
    for (const src of sources) {
      hooks.checkpoint();
      const result = await callLlm(
        adapter,
        {
          task: 'verify',
          meta,
          system,
          parts: [
            ...src.parts,
            {
              type: 'text',
              text:
                (sources.length > 1
                  ? `This PDF holds pages ${src.range[0]} to ${src.range[1]} of the lecture. Only check facts that come from these pages.\n\n`
                  : '') + verifyPrompt(JSON.stringify(draft)),
            },
          ],
          schema: VerifyResultSchema,
          maxOutputTokens: 8000,
          signal,
          cacheKey: src.cacheKey,
          model: opts.verifyModel,
        },
        hooks.onUsage,
      );
      const { draft: patched, skipped } = applyPatches(draft, result.patches);
      if (skipped.length) console.warn(`[verify] ${file.name}: skipped patches`, skipped);
      draft = { ...patched, notes: [...patched.notes, ...result.notes] };
    }
  }
  return draft;
}
