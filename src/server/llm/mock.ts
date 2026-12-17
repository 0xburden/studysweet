import fs from 'node:fs';
import path from 'node:path';
import {
  MockGuideFixtureSchema,
  type CombineDraft,
  type LectureDraft,
  type MockGuideFixture,
  type PracticeDraft,
  type PracticeVerify,
  type VerifyResult,
} from '@/lib/guide-schema';
import { mulberry32 } from '@/lib/shuffle';
import type { GenerateArgs, GenerateResult, LlmAdapter } from './adapter';

/**
 * Mock adapter (LLM_PROVIDER=mock): serves fixture JSON from
 * tests/mock-guides/ after a short delay. No network, no cost.
 * MOCK_GUIDE picks the fixture (default "renal").
 */
let cached: MockGuideFixture | undefined;
function fixture(): MockGuideFixture {
  if (cached) return cached;
  const name = (process.env.MOCK_GUIDE || 'renal').replace(/[^a-z0-9_-]/gi, '');
  const file = path.join(process.cwd(), 'tests', 'mock-guides', `${name}.json`);
  cached = MockGuideFixtureSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8')));
  return cached;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason ?? new Error('aborted'));
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(signal.reason ?? new Error('aborted'));
      },
      { once: true },
    );
  });
}

export function createMockAdapter(opts: { delayMs: number }): LlmAdapter {
  return {
    id: 'mock',
    model: 'mock',
    capabilities: { nativePdf: true, images: true, maxPdfPagesPerCall: 100 },
    async generate<T>(args: GenerateArgs<T>): Promise<GenerateResult<T>> {
      await sleep(opts.delayMs, args.signal);
      const fx = fixture();
      const lecture = (): LectureDraft => {
        const i = args.meta?.lectureIndex ?? 0;
        return structuredClone(fx.lectures[i % fx.lectures.length]);
      };
      let output: unknown;
      switch (args.task) {
        case 'lecture':
        case 'lectureChunk':
        case 'merge':
          output = lecture();
          break;
        case 'lectureContent': {
          const { mcqs: _m, ...content } = lecture();
          output = content;
          break;
        }
        case 'lectureMcqs':
          output = { mcqs: lecture().mcqs };
          break;
        case 'verify': {
          const v: VerifyResult = { patches: [], notes: [] };
          output = v;
          break;
        }
        case 'combine': {
          const c: CombineDraft = {
            title: fx.title,
            shortTitle: fx.shortTitle,
            subtitle: fx.subtitle,
            sourceCredit: fx.sourceCredit,
            cover: fx.cover,
            notes: [],
          };
          output = c;
          break;
        }
        case 'practice':
          output = mockPractice(args.meta?.practiceCounts ?? [1]);
          break;
        case 'practiceVerify': {
          const v: PracticeVerify = { reviews: [], patches: [], notes: [] };
          output = v;
          break;
        }
        default:
          throw new Error(`mock adapter: unsupported task ${args.task}`);
      }
      const parsed = args.schema.parse(output);
      return { output: parsed, model: 'mock', usage: { inputTokens: 1000, outputTokens: 500 } };
    },
  };
}

const WORDS =
  'azotemia isosthenuria proteinuria glomerulus tubule nephron creatinine phosphate potassium calcitriol renin aldosterone angiotensin erythropoietin anemia hypertension retina choroid amlodipine benazepril telmisartan diet hydration fluid dehydration vomiting uremia ulcer gastric appetite weight muscle cachexia sodium chloride bicarbonate acidosis urolith cystocentesis culture sediment cast crystal ultrasound kidney cortex medulla pelvis ureter bladder urethra feline canine senior juvenile hyperthyroid diabetic cushingoid'.split(
    ' ',
  );
let practiceNonce = 0;

/** Distinct synthetic questions (random content words, so duplicate checks pass). */
function mockPractice(counts: number[]): PracticeDraft {
  const rand = mulberry32(0x5eed + practiceNonce++ * 7919);
  const pick = (n: number) => {
    const out = new Set<string>();
    while (out.size < n) out.add(WORDS[Math.floor(rand() * WORDS.length)]);
    return [...out];
  };
  const mcqs: PracticeDraft['mcqs'] = [];
  counts.forEach((n, ref) => {
    for (let k = 0; k < n; k++) {
      const w = pick(7);
      const id = Math.floor(rand() * 1e6);
      mcqs.push({
        stem: `Practice case ${id}: ${w.slice(0, 5).join(', ')}. Which finding fits best?`,
        correct: `${w[5]} change`,
        distractors: [`${w[6]} change`, `No ${w[5]} change`, `${w[0]} reversal`],
        rationale: `Mock rationale on ${w[5]}.`,
        objectiveRef: ref,
      });
    }
  });
  return { mcqs, notes: [] };
}

/** The fixture itself (used to fill guide-level fields like courseLabel in mock runs). */
export function mockFixture(): MockGuideFixture {
  return fixture();
}
