import { GenerationConfigSchema } from '@/lib/config';
import {
  PracticeDraftSchema,
  PracticeVerifySchema,
  type McqDraft,
  type Note,
  type PracticeVerify,
  type VerifyPatch,
} from '@/lib/guide-schema';
import { questionId } from '@/lib/ids';
import { filterDuplicates } from '@/lib/learning/dedupe';
import type { PracticeQuestion, PracticeRequestSchema, PracticeResponse } from '@/lib/practice';
import { richToPlain, stripEmphasis } from '@/lib/richtext';
import { assignBalancedLetters } from '@/lib/shuffle';
import type { z } from 'zod';
import { SpendCapError } from '../guard/spend';
import type { LlmAdapter } from '../llm/adapter';
import { outputCap } from '../modelInfo';
import { callLlm, type UsageSink } from '../pipeline/llmCall';
import { cleanText, dedupeNotes, mapStrings, validateMcq } from '../pipeline/postprocess';
import { practicePrompt, practiceVerifyPrompt, systemPrompt, type PracticeTarget } from '../prompts';

export type ParsedPracticeRequest = z.output<typeof PracticeRequestSchema>;

/** Spare questions requested on top of the target, to absorb ones the checks reject. */
export function spareCount(total: number): number {
  return Math.min(3, Math.ceil(total * 0.25));
}

/** Rough output tokens per practice MCQ (stem, 4 options, rationale, JSON overhead). */
export const TOKENS_PER_QUESTION = 450;

type Candidate = McqDraft & { objectiveRef: number };

/**
 * Write fresh questions for the requested objectives from the learner's
 * guide text: GENERATE → deterministic lint + duplicate filter → VERIFY
 * (verdicts + patches) → lint + duplicate filter again → per-objective trim
 * → balanced letters and stable ids.
 */
export async function runPractice(
  req: ParsedPracticeRequest,
  deps: { adapter: LlmAdapter; onUsage: UsageSink; signal: AbortSignal; verifyModel?: string; seedKey: string },
): Promise<PracticeResponse> {
  const { adapter, onUsage, signal } = deps;
  const total = req.targets.reduce((n, t) => n + t.count, 0);
  const ask = total + spareCount(total);
  // Ask for spares in proportion: one extra per target from the top, until the spare budget is used.
  const counts = req.targets.map((t, i) => t.count + (i < ask - total ? 1 : 0));
  const targets: PracticeTarget[] = req.targets.map((t, i) => ({ lecture: req.lectures[t.lecture].title, objective: t.objective, count: counts[i] }));
  const reference = req.lectures.map((l) => l.reference).join('\n\n---\n\n');
  const avoid = req.avoid;
  const system = systemPrompt(GenerationConfigSchema.parse({ output: 'quiz', mcqsPerLecture: 1, subject: req.subject, examStyle: req.examStyle }));
  const cap = outputCap(adapter.model);

  const draft = await callLlm(
    adapter,
    {
      task: 'practice',
      meta: { practiceCounts: counts },
      system,
      parts: [{ type: 'text', text: practicePrompt({ mode: req.mode, count: ask, targets, reference, avoid }) }],
      schema: PracticeDraftSchema,
      maxOutputTokens: Math.min(cap, ask * TOKENS_PER_QUESTION * 2 + 2000),
      signal,
    },
    onUsage,
  );
  const written = draft.mcqs.length;
  const notes: Note[] = [...draft.notes];

  let candidates = lint(mapStrings(draft.mcqs, (s) => cleanText(s, true)), req.targets.length);
  candidates = dedupe(candidates, avoid);

  if (candidates.length > 0) {
    let verify: PracticeVerify | null = null;
    try {
      verify = await callLlm(
        adapter,
        {
          task: 'practiceVerify',
          system,
          parts: [
            {
              type: 'text',
              text: practiceVerifyPrompt({ targets, reference, avoid, questionsJson: JSON.stringify({ mcqs: candidates }) }),
            },
          ],
          schema: PracticeVerifySchema,
          maxOutputTokens: Math.min(cap, 8000),
          signal,
          model: deps.verifyModel,
        },
        onUsage,
      );
    } catch (err) {
      if (signal.aborted || err instanceof SpendCapError) throw err;
      console.warn('[practice] verify failed; returning unverified questions', err);
      notes.push({ type: 'unreadable', text: 'These questions could not be double-checked this time; treat any surprising answer with care.' });
    }
    if (verify) {
      const drop = new Set(verify.reviews.filter((r) => r.verdict === 'drop').map((r) => r.index));
      const patched = applyQuestionPatches(candidates, verify.patches);
      candidates = lint(
        mapStrings(
          patched.filter((_, i) => !drop.has(i)),
          (s) => cleanText(s, true),
        ),
        req.targets.length,
      );
      candidates = dedupe(candidates, avoid);
      notes.push(...verify.notes);
    }
  }

  // Trim to the requested count per objective, keeping the model's order.
  const perTarget = new Map<number, number>();
  const kept = candidates.filter((q) => {
    const n = perTarget.get(q.objectiveRef) ?? 0;
    if (n >= req.targets[q.objectiveRef].count) return false;
    perTarget.set(q.objectiveRef, n + 1);
    return true;
  });
  req.targets.forEach((t, i) => {
    const got = perTarget.get(i) ?? 0;
    if (got < t.count) {
      notes.push({
        type: 'coverage',
        text: `Only ${got} of ${t.count} new question${t.count === 1 ? '' : 's'} passed the checks for: ${richToPlain(t.objective)}.`,
      });
    }
  });

  const lettered = assignBalancedLetters(kept, deps.seedKey);
  const questions: PracticeQuestion[] = kept.map((q, i) => {
    const stem = stripEmphasis(q.stem);
    return {
      id: questionId(stem, stripEmphasis(q.correct)),
      objectiveId: req.targets[q.objectiveRef].objectiveId,
      stem,
      options: lettered[i].options.map(stripEmphasis),
      answer: lettered[i].answer,
      rationale: q.rationale,
    };
  });
  const cleanNotes = dedupeNotes(notes.map((n) => ({ ...n, text: cleanText(n.text, true) })).filter((n) => n.text));
  return { questions, notes: cleanNotes, dropped: Math.max(0, written - questions.length) };
}

/** Longest stem/option/rationale accepted (the browser's question bank enforces the same limits). */
export const PRACTICE_TEXT_LIMITS = { stem: 2000, option: 1000, rationale: 2000 } as const;

/** Structural checks (no LLM): one correct + three distinct distractors, a valid target, sane lengths. */
function lint(mcqs: McqDraft[], targetCount: number): Candidate[] {
  const out: Candidate[] = [];
  const L = PRACTICE_TEXT_LIMITS;
  for (const q of mcqs) {
    const ref = q.objectiveRef;
    if (ref === null || !Number.isInteger(ref) || ref < 0 || ref >= targetCount) continue;
    if (q.stem.length > L.stem || q.rationale.length > L.rationale || [q.correct, ...q.distractors].some((o) => o.length > L.option)) continue;
    const { mcq } = validateMcq(q);
    if (mcq) out.push({ ...mcq, objectiveRef: ref });
  }
  return out;
}

/** Drop questions too close to a seen one or to an earlier new one (deterministic). */
function dedupe(candidates: Candidate[], avoid: Array<{ stem: string; answer: string }>): Candidate[] {
  return filterDuplicates(
    candidates.map((c) => ({ c, stem: c.stem, answer: c.correct })),
    avoid,
  ).kept.map((x) => x.c);
}

const PATCHABLE = /^\/mcqs\/(\d+)\/(stem|correct|rationale|distractors\/(\d+))$/;

/** Apply verify patches to the question fields only (stem, correct, rationale, a distractor). */
export function applyQuestionPatches<T extends McqDraft>(mcqs: T[], patches: VerifyPatch[]): T[] {
  const out = mcqs.map((q) => ({ ...q, distractors: [...q.distractors] }));
  for (const p of patches) {
    const m = PATCHABLE.exec(p.path);
    if (!m || typeof p.fix !== 'string' || !p.fix.trim()) continue;
    const q = out[Number(m[1])];
    if (!q) continue;
    if (m[3] !== undefined) {
      const j = Number(m[3]);
      if (j < q.distractors.length) q.distractors[j] = p.fix;
    } else {
      (q as Record<'stem' | 'correct' | 'rationale', string>)[m[2] as 'stem' | 'correct' | 'rationale'] = p.fix;
    }
  }
  return out;
}
