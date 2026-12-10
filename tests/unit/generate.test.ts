import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { GenerationConfigSchema } from '@/lib/config';
import { LectureContentDraftSchema, LectureDraftSchema, McqListDraftSchema, MockGuideFixtureSchema, VerifyResultSchema } from '@/lib/guide-schema';
import { resetEnvCache } from '@/server/env';
import { LlmError, type GenerateArgs, type LlmAdapter, type LlmTask } from '@/server/llm/adapter';
import { anthropicPdfPageLimit, loadModelInfo, outputCap, resetModelInfo } from '@/server/modelInfo';
import { inspectPdf } from '@/server/pdf/inspect';
import { runLecture } from '@/server/pipeline/generateLecture';

const fixture = MockGuideFixtureSchema.parse(
  JSON.parse(fs.readFileSync(path.resolve(__dirname, '../mock-guides/renal.json'), 'utf8')),
);
const lecture = fixture.lectures[0];
type Call = { task: LlmTask; cacheKey?: string; system: string; maxOutputTokens: number };

function fakeAdapter(failSectionWithLength: boolean): { adapter: LlmAdapter; calls: Call[] } {
  const calls: Call[] = [];
  const adapter: LlmAdapter = {
    id: 'mock',
    model: 'fake',
    capabilities: { nativePdf: true, images: true, maxPdfPagesPerCall: 100 },
    async generate<T>(args: GenerateArgs<T>) {
      calls.push({ task: args.task, cacheKey: args.cacheKey, system: args.system, maxOutputTokens: args.maxOutputTokens });
      const usage = { inputTokens: 10, outputTokens: 5 };
      if (args.task === 'lecture' && failSectionWithLength) throw new LlmError('too long', false, usage, 'length');
      const { mcqs, ...content } = structuredClone(lecture);
      const out =
        args.task === 'lecture' ? LectureDraftSchema.parse(lecture)
        : args.task === 'lectureContent' ? LectureContentDraftSchema.parse(content)
        : args.task === 'lectureMcqs' ? McqListDraftSchema.parse({ mcqs })
        : VerifyResultSchema.parse({ patches: [{ path: '/objectives/0/answer', problem: 'p', fix: 'verified answer' }], notes: [] });
      return { output: out as T, usage, model: 'fake' };
    },
  };
  return { adapter, calls };
}

async function jobFile() {
  const doc = await PDFDocument.create();
  for (let i = 0; i < 3; i++) doc.addPage().drawText(`Chronic kidney disease slide ${i + 1} with enough text to be healthy.`);
  const bytes = await doc.save();
  const inspection = await inspectPdf('ckd.pdf', bytes);
  return { name: 'ckd.pdf', bytes, pages: inspection.pages, inspection };
}

const hooks = () => ({ onStage: vi.fn(), onUsage: vi.fn(), checkpoint: vi.fn() });

beforeEach(() => {
  vi.stubEnv('LLM_PROVIDER', 'mock');
  resetEnvCache();
});
afterEach(() => {
  vi.unstubAllEnvs();
  resetEnvCache();
  resetModelInfo();
});

describe('runLecture', () => {
  const cfg = GenerationConfigSchema.parse({});

  it('single call + verify, with the full output budget', async () => {
    const { adapter, calls } = fakeAdapter(false);
    const h = hooks();
    const draft = await runLecture({ adapter, cfg, file: await jobFile(), lectureIndex: 0, lectureCount: 1, cacheKeyBase: 'j:0', signal: new AbortController().signal, hooks: h });
    expect(calls.map((c) => c.task)).toEqual(['lecture', 'verify']);
    expect(calls[0].maxOutputTokens).toBe(32000); // default cap without model info
    expect(draft.objectives[0].answer).toBe('verified answer');
    expect(h.onUsage).toHaveBeenCalledTimes(2);
  });

  it('splits into content + MCQs when the response hits the output limit', async () => {
    const { adapter, calls } = fakeAdapter(true);
    const h = hooks();
    const draft = await runLecture({ adapter, cfg, file: await jobFile(), lectureIndex: 0, lectureCount: 1, cacheKeyBase: 'j:0', signal: new AbortController().signal, hooks: h });
    expect(calls.map((c) => c.task)).toEqual(['lecture', 'lectureContent', 'lectureMcqs', 'verify']);
    expect(draft.mcqs).toHaveLength(lecture.mcqs.length);
    expect(draft.pearls).toHaveLength(lecture.pearls.length);
    expect(h.onUsage).toHaveBeenCalledTimes(4); // the failed call is billed too
  });
});

describe('model limits', () => {
  it('reads max output and context from the Anthropic models API', async () => {
    vi.stubEnv('LLM_PROVIDER', 'anthropic');
    vi.stubEnv('ANTHROPIC_API_KEY', 'k');
    resetEnvCache();
    const f = vi.fn(async () => new Response(JSON.stringify({ id: 'claude-sonnet-5-5', max_tokens: 128000, max_input_tokens: 1000000 })));
    await loadModelInfo(f as unknown as typeof fetch);
    expect(outputCap('claude-sonnet-5-5')).toBe(64000); // capped at OUTPUT_CEILING
    expect(anthropicPdfPageLimit('claude-sonnet-5-5')).toBe(600);
  });
  it('falls back to conservative defaults', async () => {
    vi.stubEnv('LLM_PROVIDER', 'anthropic');
    vi.stubEnv('ANTHROPIC_API_KEY', 'k');
    resetEnvCache();
    const f = vi.fn(async () => new Response('nope', { status: 500 }));
    await loadModelInfo(f as unknown as typeof fetch);
    expect(outputCap('claude-sonnet-5-5')).toBe(32000);
    expect(anthropicPdfPageLimit('claude-sonnet-5-5')).toBe(100);
  });
});

describe('quiz-only mode', () => {
  const cfg = GenerationConfigSchema.parse({ output: 'quiz', mcqsPerLecture: 40 });

  it('allows up to 60 questions for quizzes but 30 for guides', () => {
    expect(GenerationConfigSchema.safeParse({ output: 'quiz', mcqsPerLecture: 60 }).success).toBe(true);
    expect(GenerationConfigSchema.safeParse({ output: 'quiz', mcqsPerLecture: 61 }).success).toBe(false);
    expect(GenerationConfigSchema.safeParse({ output: 'guide', mcqsPerLecture: 31 }).success).toBe(false);
    expect(GenerationConfigSchema.safeParse({ output: 'quiz', mcqsPerLecture: 0 }).success).toBe(false);
  });

  it('generates questions only, and writes them in two batches if the output limit is hit', async () => {
    const calls: Array<{ task: LlmTask; text: string }> = [];
    let first = true;
    const adapter: LlmAdapter = {
      id: 'mock',
      model: 'fake',
      capabilities: { nativePdf: true, images: true, maxPdfPagesPerCall: 100 },
      async generate<T>(args: GenerateArgs<T>) {
        const text = args.parts.filter((p) => p.type === 'text').map((p) => (p as { text: string }).text).join('\n');
        calls.push({ task: args.task, text });
        const usage = { inputTokens: 10, outputTokens: 5 };
        if (args.task === 'lecture' && first) {
          first = false;
          throw new LlmError('too long', false, usage, 'length');
        }
        if (args.task === 'verify') return { output: VerifyResultSchema.parse({ patches: [], notes: [] }) as T, usage, model: 'fake' };
        const n = Number(/exactly (\d+) MCQs|Write (\d+) MORE/.exec(text)?.slice(1).find(Boolean) ?? 0);
        const mcqs = Array.from({ length: n }, (_, i) => ({ ...lecture.mcqs[i % lecture.mcqs.length], stem: `${args.task} q${i}` }));
        const out = { title: 'CKD', shortTitle: 'CKD', lecturer: null, objectivesKind: 'objectives', objectives: [{ objective: 'Stage CKD' }], mcqs, notes: [] };
        return { output: out as T, usage, model: 'fake' };
      },
    };
    const draft = await runLecture({ adapter, cfg, file: await jobFile(), lectureIndex: 0, lectureCount: 1, cacheKeyBase: 'j:0', signal: new AbortController().signal, hooks: hooks() });
    expect(calls.map((c) => c.task)).toEqual(['lecture', 'lecture', 'lectureMcqs', 'verify']);
    expect(calls[0].text).toMatch(/QUIZ-ONLY/);
    expect(calls[1].text).toMatch(/exactly 20 MCQs/);
    expect(calls[2].text).toMatch(/Write 20 MORE/);
    expect(calls[2].text).toContain('lecture q0'); // second batch sees the first batch's stems
    expect(draft.mcqs).toHaveLength(40);
    expect(draft.pearls).toEqual([]);
    expect(draft.objectives[0]).toEqual({ objective: 'Stage CKD', answer: '' });
  });
});
