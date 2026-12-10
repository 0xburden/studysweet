import type { GenerationConfig } from '@/lib/config';
import type { ZodType } from 'zod';
import {
  LectureContentDraftSchema,
  LectureDraftSchema,
  McqListDraftSchema,
  QuizLectureDraftSchema,
  VerifyResultSchema,
  type LectureDraft,
  type QuizLectureDraft,
  type NoteDraft,
  type VerifyResult,
} from '@/lib/guide-schema';
import { LlmError, type LlmAdapter, type LlmPart, type LlmTask } from '../llm/adapter';
import { outputCap } from '../modelInfo';
import { pdfInputMode } from '../llm';
import { buildTextParts } from '../pdf/extractText';
import { chunkRanges, splitPdf } from '../pdf/split';
import type { JobFile } from '../jobs/types';
import {
  chunkPrompt,
  contentOnlyNote,
  lecturePrompt,
  mcqsPrompt,
  mergePrompt,
  quizMergePrompt,
  quizMorePrompt,
  quizPrompt,
  systemPrompt,
  verifyPrompt,
} from '../prompts';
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

/** A quiz draft as a lecture draft with empty guide sections (objectives kept for coverage). */
export function quizToLectureDraft(q: QuizLectureDraft): LectureDraft {
  return {
    title: q.title,
    shortTitle: q.shortTitle,
    lecturer: q.lecturer,
    objectivesKind: q.objectivesKind,
    objectives: q.objectives.map((o) => ({ objective: o.objective, answer: '' })),
    keyTables: [],
    casesTitle: null,
    cases: [],
    pearls: [],
    knowForExam: [],
    supplementBox: null,
    rapidReview: [],
    mcqs: q.mcqs,
    notes: q.notes,
  };
}

export function isLengthError(err: unknown): boolean {
  return err instanceof LlmError && err.kind === 'length';
}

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
  const outCap = outputCap(adapter.model);
  const meta = { lectureIndex: opts.lectureIndex, lectureCount: opts.lectureCount };
  hooks.onStage('generating');
  const { sources, extraNotes } = await buildSources(adapter, file, opts.cacheKeyBase);

  /** One structured call over a source PDF (the doc parts come first, then the task prompt). */
  async function pdfCall<T>(
    src: Source,
    schema: ZodType<T>,
    task: LlmTask,
    prompt: string,
    maxOutputTokens: number,
    model?: string,
  ): Promise<T> {
    return callLlm(
      adapter,
      {
        task,
        meta,
        system,
        parts: [...src.parts, { type: 'text', text: prompt }],
        schema,
        maxOutputTokens,
        signal,
        cacheKey: src.cacheKey,
        model,
      },
      hooks.onUsage,
    );
  }

  /**
   * Generate a section from one source. If the single response runs out of
   * output tokens, split the work: the section without MCQs, then the MCQs,
   * each with the full output budget.
   */
  async function generateSection(src: Source, prompt: string, mcqCount: number, task: LlmTask): Promise<LectureDraft> {
    try {
      return await pdfCall(src, LectureDraftSchema, task, prompt, outCap);
    } catch (err) {
      if (!isLengthError(err)) throw err;
      console.warn(`[generate] ${file.name}: output limit reached; splitting into content + MCQs`);
      hooks.checkpoint();
      const content = await pdfCall(src, LectureContentDraftSchema, 'lectureContent', `${prompt}\n\n${contentOnlyNote()}`, outCap);
      if (mcqCount === 0) return { ...content, mcqs: [] };
      hooks.checkpoint();
      const { mcqs } = await pdfCall(src, McqListDraftSchema, 'lectureMcqs', mcqsPrompt(content.objectives, mcqCount), outCap);
      return { ...content, mcqs };
    }
  }

  /**
   * Quiz-only generation for one source. If the response runs out of output
   * tokens, write the questions in two batches (the second sees the first's
   * stems so it doesn't repeat them).
   */
  async function generateQuiz(src: Source, promptFor: (n: number) => string, n: number, task: LlmTask): Promise<QuizLectureDraft> {
    try {
      return await pdfCall(src, QuizLectureDraftSchema, task, promptFor(n), outCap);
    } catch (err) {
      if (!isLengthError(err) || n < 2) throw err;
      console.warn(`[quiz] ${file.name}: output limit reached; writing ${n} questions in two batches`);
      const firstN = Math.ceil(n / 2);
      hooks.checkpoint();
      const first = await pdfCall(src, QuizLectureDraftSchema, task, promptFor(firstN), outCap);
      hooks.checkpoint();
      const more = await pdfCall(
        src,
        QuizLectureDraftSchema,
        'lectureMcqs',
        quizMorePrompt(first.objectives, first.mcqs.map((m) => m.stem), n - first.mcqs.length),
        outCap,
      );
      return { ...first, mcqs: [...first.mcqs, ...more.mcqs], notes: [...first.notes, ...more.notes] };
    }
  }

  async function generateQuizDraft(): Promise<LectureDraft> {
    let quiz: QuizLectureDraft;
    if (sources.length === 1) {
      quiz = await generateQuiz(sources[0], (n) => quizPrompt({ ...cfg, mcqsPerLecture: n }), cfg.mcqsPerLecture, 'lecture');
    } else {
      const perPart = Math.max(3, Math.ceil((cfg.mcqsPerLecture * 1.3) / sources.length));
      const parts: QuizLectureDraft[] = new Array(sources.length);
      let nextChunk = 0;
      const worker = async () => {
        while (nextChunk < sources.length) {
          const i = nextChunk++;
          const src = sources[i];
          hooks.checkpoint();
          const note = `This PDF is pages ${src.range[0]} to ${src.range[1]} of a ${file.pages}-page lecture ("${file.name}"), part ${i + 1} of ${sources.length}. Base the questions only on these pages; a later step merges the parts.`;
          parts[i] = await generateQuiz(src, (n) => quizPrompt({ ...cfg, mcqsPerLecture: n }, note), perPart, 'lectureChunk');
        }
      };
      await Promise.all([worker(), worker()]);
      hooks.checkpoint();
      quiz = await callLlm(
        adapter,
        {
          task: 'merge',
          meta,
          system,
          parts: [
            {
              type: 'text',
              text: quizMergePrompt({
                partCount: parts.length,
                fileName: file.name,
                totalPages: file.pages,
                mcqCount: cfg.mcqsPerLecture,
                partsJson: JSON.stringify(parts),
              }),
            },
          ],
          schema: QuizLectureDraftSchema,
          maxOutputTokens: outCap,
          signal,
        },
        hooks.onUsage,
      );
    }
    return quizToLectureDraft(quiz);
  }

  let draft: LectureDraft;
  if (cfg.output === 'quiz') {
    draft = await generateQuizDraft();
  } else if (sources.length === 1) {
    draft = await generateSection(sources[0], lecturePrompt(cfg), cfg.mcqsPerLecture, 'lecture');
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
        const prompt =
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
          });
        parts[i] = await generateSection(src, prompt, perPart, 'lectureChunk');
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
        maxOutputTokens: outCap,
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
      const prompt =
        (sources.length > 1
          ? `This PDF holds pages ${src.range[0]} to ${src.range[1]} of the lecture. Only check facts that come from these pages.\n\n`
          : '') + verifyPrompt(JSON.stringify(draft));
      let result: VerifyResult;
      try {
        result = await pdfCall(src, VerifyResultSchema, 'verify', prompt, Math.min(outCap, 16_000), opts.verifyModel);
      } catch (err) {
        // A failed audit shouldn't throw away a good section.
        if (signal.aborted || err instanceof SpendCapError) throw err;
        console.warn(`[verify] ${file.name}: verify failed, keeping unverified section`, err);
        draft = { ...draft, notes: [...draft.notes, { type: 'unreadable', text: 'The verify pass could not complete for part of this lecture; double-check numbers against the slides.' }] };
        continue;
      }
      const { draft: patched, skipped } = applyPatches(draft, result.patches);
      if (skipped.length) console.warn(`[verify] ${file.name}: skipped patches`, skipped);
      draft = { ...patched, notes: [...patched.notes, ...result.notes] };
    }
  }
  return draft;
}
