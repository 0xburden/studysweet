import { z } from 'zod';

/**
 * Generation-time config: changes what the LLM produces (costs tokens).
 * Note: zod 4 `.default()` returns the default as-is without parsing, so nested
 * objects use `.prefault({})` to get their inner defaults applied.
 */
export const SectionsSchema = z.object({
  objectives: z.literal(true).default(true), // always on
  keyTables: z.boolean().default(true),
  cases: z.boolean().default(true),
  pearls: z.boolean().default(true),
  knowForExam: z.boolean().default(true),
  coverSummary: z.boolean().default(true), // comparison / numbers table
  rapidReview: z.boolean().default(true),
});

/** Max MCQs per lecture: study guides keep MCQs to a page or two; quiz-only can go further. */
export const MCQ_CAP = { guide: 30, quiz: 60 } as const;

export const GenerationConfigSchema = z
  .object({
  /** 'guide' = full study guide; 'quiz' = practice questions only. */
  output: z.enum(['guide', 'quiz']).default('guide'),
  mode: z.enum(['combined', 'perFile']).default('combined'),
  depth: z.enum(['quick', 'standard', 'deep']).default('quick'),
  mcqsPerLecture: z.number().int().min(0).max(MCQ_CAP.quiz).default(15),
  sections: SectionsSchema.prefault({}),
  subject: z.string().max(80).default('Veterinary medicine'),
  examStyle: z.string().max(80).default('certification-style multiple choice'),
  avoidEmDashes: z.boolean().default(true),
  verifyPass: z.boolean().default(true),
  customInstructions: z.string().max(2000).default(''),
  courseLabel: z.string().max(80).optional(),
  })
  .superRefine((c, ctx) => {
    if (c.mcqsPerLecture > MCQ_CAP[c.output]) {
      ctx.addIssue({ code: 'custom', path: ['mcqsPerLecture'], message: `at most ${MCQ_CAP[c.output]} per lecture for ${c.output === 'quiz' ? 'quizzes' : 'study guides'}` });
    }
    if (c.output === 'quiz' && c.mcqsPerLecture < 1) {
      ctx.addIssue({ code: 'custom', path: ['mcqsPerLecture'], message: 'a quiz needs at least 1 question per lecture' });
    }
  });

export type GenerationConfig = z.infer<typeof GenerationConfigSchema>;
export type GenerationConfigInput = z.input<typeof GenerationConfigSchema>;

export const THEMES = ['pink', 'light', 'dark'] as const;
export type ThemeName = (typeof THEMES)[number];

/** Render-time config: free to change after generation. */
export const RenderConfigSchema = z.object({
  theme: z.enum(THEMES).default('pink'),
  density: z.enum(['compact', 'comfortable']).default('compact'),
  includeAnswerKey: z.boolean().default(true),
  mcqColumns: z.union([z.literal(1), z.literal(2)]).default(2),
});

export type RenderConfig = z.infer<typeof RenderConfigSchema>;

export const DEFAULT_GENERATION_CONFIG: GenerationConfig = GenerationConfigSchema.parse({});
export const DEFAULT_RENDER_CONFIG: RenderConfig = RenderConfigSchema.parse({});

/** Parse render config from URL search params (strings). Invalid values fall back to defaults. */
export function renderConfigFromSearchParams(
  sp: URLSearchParams | Record<string, string | string[] | undefined>,
): RenderConfig {
  const get = (k: string): string | undefined => {
    if (sp instanceof URLSearchParams) return sp.get(k) ?? undefined;
    const v = sp[k];
    return Array.isArray(v) ? v[0] : v;
  };
  const raw: Record<string, unknown> = {};
  const theme = get('theme');
  if (theme) raw.theme = theme;
  const density = get('density');
  if (density) raw.density = density;
  const iak = get('includeAnswerKey');
  if (iak !== undefined) raw.includeAnswerKey = iak !== 'false' && iak !== '0';
  const cols = get('mcqColumns');
  if (cols) raw.mcqColumns = Number(cols);
  const parsed = RenderConfigSchema.safeParse(raw);
  return parsed.success ? parsed.data : DEFAULT_RENDER_CONFIG;
}

export function renderConfigToSearchParams(rc: RenderConfig): URLSearchParams {
  return new URLSearchParams({
    theme: rc.theme,
    density: rc.density,
    includeAnswerKey: String(rc.includeAnswerKey),
    mcqColumns: String(rc.mcqColumns),
  });
}

/**
 * Depth presets, used by prompts and the cost estimate. `expectedOutputTokens`
 * feeds the pre-flight estimate only; the per-call output cap comes from the
 * model's own limit (server/modelInfo.ts).
 */
export const DEPTH_PRESETS = {
  quick: {
    objectives: 'precise, 1 to 4 sentences each',
    keyTables: '0 to 2',
    pearls: '8 to 12',
    knowForExam: '5 to 7',
    length: 'about 2 to 3 pages plus MCQs',
    expectedOutputTokens: 16_000,
    words: 'about 2,500 to 3,500 words, not counting MCQs',
  },
  standard: {
    objectives: 'fuller answers',
    keyTables: '1 to 4',
    pearls: '10 to 16',
    knowForExam: '6 to 8',
    length: 'about 3 to 5 pages plus MCQs',
    expectedOutputTokens: 24_000,
    words: 'about 4,000 to 5,500 words, not counting MCQs',
  },
  deep: {
    objectives: 'exhaustive, with all numbers',
    keyTables: 'up to 6',
    pearls: '14 to 20',
    knowForExam: '8 to 10',
    length: 'about 5 to 8 pages plus MCQs',
    expectedOutputTokens: 32_000,
    words: 'about 6,000 to 9,000 words, not counting MCQs',
  },
} as const;
