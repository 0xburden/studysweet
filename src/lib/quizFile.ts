import { z } from 'zod';
import { GuideBundleSchema, GuideSchema, McqSchema, NoteSchema, OptionalId, type Guide, type GuideBundle, type Note } from './guide-schema';
import { withStableIds } from './objectives';

/**
 * Standalone quiz file: just the practice questions (server-assigned letters
 * and rationales), grouped by lecture. Small enough to share; reopens in the
 * quiz interface with no server state and no AI cost.
 */
export const QuizFileSchema = z.object({
  kind: z.literal('studysweet-quiz'),
  version: z.literal(1),
  title: z.string(),
  exportedAt: z.string(),
  lectures: z
    .array(
      z.object({
        title: z.string(),
        shortTitle: z.string(),
        /**
         * Objective labels with stable ids (no answers: a quiz file carries no
         * study content). Older exports have none; MCQs then fall back to objectiveRef.
         */
        objectives: z.array(z.object({ id: OptionalId, objective: z.string().max(1000) })).default([]),
        mcqs: z.array(McqSchema),
        /** Discrepancies, corrections, coverage gaps (optional: older exports have none). */
        notes: z.array(NoteSchema).default([]),
      }),
    )
    .min(1),
  notes: z.array(NoteSchema).default([]),
});
export type QuizFile = z.infer<typeof QuizFileSchema>;

/** What the quiz UI needs (a Guide also satisfies this). */
export type QuizSource = {
  title: string;
  lectures: Array<{
    title: string;
    shortTitle: string;
    /** Guides carry answers (study content); quiz files carry labels only. */
    objectives?: Array<{ id?: string; objective: string; answer?: string }>;
    mcqs: QuizFile['lectures'][number]['mcqs'];
    notes?: Note[];
  }>;
  notes?: Note[];
};

/** Every note in a quiz source, tagged with its lecture. */
export function quizNotes(src: QuizSource): Array<Note & { lecture: string | null }> {
  return [
    ...(src.notes ?? []).map((n) => ({ ...n, lecture: null })),
    ...src.lectures.flatMap((l) => (l.notes ?? []).map((n) => ({ ...n, lecture: l.shortTitle }))),
  ];
}

export function toQuizFile(input: Guide): QuizFile {
  const guide = withStableIds(input);
  return {
    kind: 'studysweet-quiz',
    version: 1,
    title: guide.title,
    exportedAt: new Date().toISOString(),
    lectures: guide.lectures
      .filter((l) => l.mcqs.length > 0)
      .map((l) => ({
        title: l.title,
        shortTitle: l.shortTitle,
        objectives: l.objectives.map((o) => ({ id: o.id, objective: o.objective.slice(0, 1000) })),
        mcqs: l.mcqs,
        notes: l.notes,
      })),
    notes: guide.notes,
  };
}

/** Several guides (perFile mode) → one quiz with every lecture. */
export function quizFromGuides(guides: Guide[]): QuizFile {
  if (guides.length === 1) return toQuizFile(guides[0]);
  const parts = guides.map(toQuizFile);
  return {
    ...parts[0],
    title: `${guides.length} study guides: ${guides.map((g) => g.shortTitle).join(', ')}`,
    lectures: parts.flatMap((p) => p.lectures),
    notes: parts.flatMap((p) => p.notes),
  };
}

export function quizFilename(title: string): string {
  const base = title.replace(/[^A-Za-z0-9 ._-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Study';
  return `${base} Quiz.quiz.json`;
}

export type OpenedFile = { kind: 'quiz'; quiz: QuizFile } | { kind: 'guide'; bundle: GuideBundle };

/** Parse a .json the user opened: a quiz export, a saved guide bundle, or a single guide. */
export function parseOpenedFile(text: string): OpenedFile {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  const quiz = QuizFileSchema.safeParse(json);
  if (quiz.success) {
    if (quiz.data.lectures.every((l) => l.mcqs.length === 0)) throw new Error('That quiz file has no questions.');
    return { kind: 'quiz', quiz: quiz.data };
  }
  const bundle = GuideBundleSchema.safeParse(json);
  if (bundle.success) return { kind: 'guide', bundle: bundle.data };
  const single = GuideSchema.safeParse(json);
  if (single.success) return { kind: 'guide', bundle: { version: 1, guides: [single.data] } };
  if ((json as { kind?: unknown } | null)?.kind === 'studysweet-progress') {
    throw new Error('That is a progress file. Import it on the Progress page.');
  }
  throw new Error('That file is not a study guide or quiz saved from this app.');
}

// --- session storage for the /quiz page (client only) ---
const KEY = 'studysweet:quiz';
let memory: QuizFile | null = null;
let loaded = false;

export function setSavedQuiz(q: QuizFile) {
  memory = q;
  loaded = true;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(q));
  } catch {
    // storage unavailable: keep the in-memory copy
  }
}

export function getSavedQuiz(): QuizFile | null {
  if (memory || loaded) return memory;
  loaded = true;
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw) memory = QuizFileSchema.parse(JSON.parse(raw));
  } catch {
    memory = null;
  }
  return memory;
}
