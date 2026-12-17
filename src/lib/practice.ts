import { z } from 'zod';
import { ID_RE, LETTERS, NoteSchema, type LectureSection } from './guide-schema';
import { correctText } from './objectives';
import { richToPlain } from './richtext';
import type { QuizSource } from './quizFile';
import type { QuizItem } from './quiz';
import type { Allocation } from './learning/select';
import { MAX_GENERATE } from './learning/select';

/**
 * POST /api/practice: write fresh questions for chosen objectives. The
 * client sends the guide's own text for those lectures (never the PDFs: the
 * server no longer has them) plus the questions the learner has already
 * seen, so new ones differ. Nothing is stored server-side.
 */
export const PRACTICE_LIMITS = {
  lectures: 10,
  referenceChars: 40_000,
  totalReferenceChars: 120_000,
  targets: 12,
  perTarget: 5,
  avoid: 250,
  stem: 400,
  answer: 200,
} as const;

const Id = z.string().regex(ID_RE);

export const PracticeRequestSchema = z
  .object({
    mode: z.enum(['targeted', 'retention']),
    subject: z.string().max(80).default('Veterinary medicine'),
    examStyle: z.string().max(80).default('certification-style multiple choice'),
    lectures: z
      .array(z.object({ title: z.string().min(1).max(300), reference: z.string().min(1).max(PRACTICE_LIMITS.referenceChars) }))
      .min(1)
      .max(PRACTICE_LIMITS.lectures),
    targets: z
      .array(
        z.object({
          objectiveId: Id,
          lecture: z.number().int().min(0),
          objective: z.string().min(1).max(1000),
          count: z.number().int().min(1).max(PRACTICE_LIMITS.perTarget),
        }),
      )
      .min(1)
      .max(PRACTICE_LIMITS.targets),
    avoid: z
      .array(z.object({ stem: z.string().max(PRACTICE_LIMITS.stem), answer: z.string().max(PRACTICE_LIMITS.answer).default('') }))
      .max(PRACTICE_LIMITS.avoid)
      .default([]),
  })
  .superRefine((r, ctx) => {
    if (r.targets.reduce((n, t) => n + t.count, 0) > MAX_GENERATE) {
      ctx.addIssue({ code: 'custom', path: ['targets'], message: `at most ${MAX_GENERATE} questions per request` });
    }
    if (r.targets.some((t) => t.lecture >= r.lectures.length)) {
      ctx.addIssue({ code: 'custom', path: ['targets'], message: 'target refers to a missing lecture' });
    }
    if (r.lectures.reduce((n, l) => n + l.reference.length, 0) > PRACTICE_LIMITS.totalReferenceChars) {
      ctx.addIssue({ code: 'custom', path: ['lectures'], message: 'reference material too long' });
    }
    if (new Set(r.targets.map((t) => t.objectiveId)).size !== r.targets.length) {
      ctx.addIssue({ code: 'custom', path: ['targets'], message: 'duplicate target' });
    }
  });
export type PracticeRequest = z.input<typeof PracticeRequestSchema>;

export const PracticeQuestionSchema = z.object({
  id: Id,
  objectiveId: Id,
  stem: z.string().max(2000),
  options: z.array(z.string().max(1000)).length(4),
  answer: z.enum(LETTERS),
  rationale: z.string().max(2000),
});
export type PracticeQuestion = z.infer<typeof PracticeQuestionSchema>;

export const PracticeResponseSchema = z.object({
  questions: z.array(PracticeQuestionSchema),
  notes: z.array(NoteSchema),
  /** Questions written but rejected (failed checks or too close to one already seen). */
  dropped: z.number().int().nonnegative(),
});
export type PracticeResponse = z.infer<typeof PracticeResponseSchema>;

type RefLecture = QuizSource['lectures'][number] & Partial<Pick<LectureSection, 'keyTables' | 'cases' | 'pearls' | 'knowForExam' | 'rapidReview' | 'supplementBox'>>;

const plain = (s: string) => richToPlain(s).replace(/\s+/g, ' ').trim();

/**
 * The lecture's study material as plain text: what new questions must be
 * grounded in. Guides contribute their sections; quiz files only have
 * objective labels and existing questions with rationales.
 */
export function lectureReference(lecture: RefLecture, focus: Set<number>): string {
  const lines: string[] = [`Lecture: ${plain(lecture.title)}`];
  const objectives = lecture.objectives ?? [];
  if (objectives.length) {
    lines.push('', 'Learning objectives (with the guide\'s answers where available):');
    objectives.forEach((o, i) => lines.push(`${i + 1}. ${plain(o.objective)}${o.answer?.trim() ? `: ${plain(o.answer)}` : ''}`));
  }
  for (const t of lecture.keyTables ?? []) {
    lines.push('', `Table: ${plain(t.title)}`, t.columns.map(plain).join(' | '));
    for (const r of t.rows) lines.push(r.map(plain).join(' | '));
  }
  if (lecture.cases?.length) {
    lines.push('', 'Worked cases:');
    for (const c of lecture.cases) lines.push(`- ${plain(c.case)} ${plain(c.question)} → ${plain(c.answer)}`);
  }
  if (lecture.pearls?.length) {
    lines.push('', 'Clinical pearls:');
    for (const p of lecture.pearls) lines.push(`- ${plain(p.topic)}: ${plain(p.pearl)} (exam trap: ${plain(p.trap)})`);
  }
  if (lecture.knowForExam?.length) lines.push('', 'Know for the exam:', ...lecture.knowForExam.map((k) => `- ${plain(k)}`));
  if (lecture.rapidReview?.length) lines.push('', 'Rapid review:', ...lecture.rapidReview.map((r) => `- ${plain(r.topic)}: ${plain(r.fact)}`));
  if (lecture.supplementBox) lines.push('', `Not examined (${plain(lecture.supplementBox.title)}): ${lecture.supplementBox.bullets.map(plain).join('; ')}`);
  const notes = (lecture.notes ?? []).filter((n) => n.type !== 'coverage');
  if (notes.length) lines.push('', 'Source notes (corrections and discrepancies; these decide which answer is right):', ...notes.map((n) => `- ${n.type}: ${plain(n.text)}`));
  const existing = lecture.mcqs.filter((m) => m.objectiveRef !== null && focus.has(m.objectiveRef));
  if (existing.length) {
    lines.push('', 'Existing questions on the target objectives (reference for facts only; do not reuse them):');
    for (const m of existing) lines.push(`- Q: ${plain(m.stem)} A: ${plain(correctText(m))}. Why: ${plain(m.rationale)}`);
  }
  return lines.join('\n').slice(0, PRACTICE_LIMITS.referenceChars);
}

/** Build the request for the questions a plan still needs. */
export function buildPracticeRequest(opts: {
  source: QuizSource & { config?: { subject: string; examStyle: string } };
  mode: 'targeted' | 'retention';
  generate: Allocation[];
  /** Everything the learner has seen plus every existing question for these objectives. */
  avoid: Array<{ stem: string; answer: string }>;
}): PracticeRequest {
  const lectureIdx = [...new Set(opts.generate.map((g) => g.row.lectureIndex))].sort((a, b) => a - b);
  const focusBy = new Map<number, Set<number>>();
  for (const g of opts.generate) {
    const set = focusBy.get(g.row.lectureIndex) ?? new Set<number>();
    set.add(g.row.index);
    focusBy.set(g.row.lectureIndex, set);
  }
  // Equal shares of the total reference budget per lecture.
  const share = Math.floor(PRACTICE_LIMITS.totalReferenceChars / Math.max(1, lectureIdx.length));
  const lectures = lectureIdx.map((li) => {
    const l = opts.source.lectures[li];
    return { title: (l.title.trim() || l.shortTitle.trim() || 'Lecture').slice(0, 300), reference: lectureReference(l, focusBy.get(li)!).slice(0, share) };
  });
  return {
    mode: opts.mode,
    subject: opts.source.config?.subject?.slice(0, 80),
    examStyle: opts.source.config?.examStyle?.slice(0, 80),
    lectures,
    targets: opts.generate.map((g) => ({
      objectiveId: g.row.historyId,
      lecture: lectureIdx.indexOf(g.row.lectureIndex),
      objective: plain(g.row.text).slice(0, 1000) || `Objective ${g.row.index + 1}`,
      count: Math.min(PRACTICE_LIMITS.perTarget, g.count),
    })),
    avoid: opts.avoid.slice(0, PRACTICE_LIMITS.avoid).map((a) => ({
      stem: plain(a.stem).slice(0, PRACTICE_LIMITS.stem),
      answer: plain(a.answer).slice(0, PRACTICE_LIMITS.answer),
    })),
  };
}

/** Questions the new ones must not repeat: target-objective questions first, then everything else seen. */
export function avoidList(pool: QuizItem[], seenQuestions: Array<{ o: string | null; stem: string; answer: string }>, targetIds: Set<string>) {
  const fromPool = pool.filter((it) => it.objectiveId && targetIds.has(it.objectiveId)).map((it) => ({ stem: it.mcq.stem, answer: correctText(it.mcq) }));
  const seenTarget = seenQuestions.filter((q) => q.o && targetIds.has(q.o));
  const seenOther = seenQuestions.filter((q) => !(q.o && targetIds.has(q.o)));
  const out: Array<{ stem: string; answer: string }> = [];
  const keys = new Set<string>();
  for (const q of [...fromPool, ...seenTarget, ...seenOther]) {
    const k = q.stem.slice(0, 120);
    if (keys.has(k)) continue;
    keys.add(k);
    out.push({ stem: q.stem, answer: q.answer });
    if (out.length >= PRACTICE_LIMITS.avoid) break;
  }
  return out;
}

export async function requestPractice(body: PracticeRequest, signal?: AbortSignal): Promise<PracticeResponse> {
  const res = await fetch('/api/practice', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    let message = `Request failed (${res.status}).`;
    try {
      const b = (await res.json()) as { error?: { message?: string } };
      if (b.error?.message) message = b.error.message;
    } catch {
      // keep the generic message
    }
    throw new Error(message);
  }
  return PracticeResponseSchema.parse(await res.json());
}
