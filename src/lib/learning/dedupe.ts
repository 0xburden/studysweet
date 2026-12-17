import { contentTokens, jaccard, normText } from '../ids';

/**
 * Deterministic near-duplicate detection for question stems. A new question
 * should test the concept through a different scenario, values, or
 * application, not a reworded stem. Thresholds were picked so that a stem
 * reusing the same vignette with new numbers *and a different answer* passes,
 * while rewordings, and same-template variants with the same answer, do not.
 */
export const PARAPHRASE_SIMILARITY = 0.6;
export const SAME_ANSWER_SIMILARITY = 0.45;

export type QuestionText = { stem: string; answer?: string | null };
type Prepared = { tokens: Set<string>; answer: string; stem: string };

const prep = (q: QuestionText): Prepared => ({ tokens: contentTokens(q.stem), answer: normText(q.answer ?? ''), stem: normText(q.stem) });

export type DuplicateReason = 'identical' | 'paraphrase' | 'same-answer';

function compare(a: Prepared, b: Prepared): DuplicateReason | null {
  if (a.stem === b.stem) return 'identical';
  const sim = jaccard(a.tokens, b.tokens);
  if (sim >= PARAPHRASE_SIMILARITY) return 'paraphrase';
  if (a.answer && a.answer === b.answer && sim >= SAME_ANSWER_SIMILARITY) return 'same-answer';
  return null;
}

export function isNearDuplicate(a: QuestionText, b: QuestionText): DuplicateReason | null {
  return compare(prep(a), prep(b));
}

/**
 * Keep candidates that duplicate neither the corpus (previously seen or
 * existing questions) nor an earlier kept candidate.
 */
export function filterDuplicates<T extends QuestionText>(
  candidates: T[],
  corpus: QuestionText[],
): { kept: T[]; dropped: Array<{ item: T; reason: DuplicateReason }> } {
  const seen = corpus.map(prep);
  const kept: T[] = [];
  const dropped: Array<{ item: T; reason: DuplicateReason }> = [];
  for (const c of candidates) {
    const p = prep(c);
    let reason: DuplicateReason | null = null;
    for (const s of seen) {
      reason = compare(p, s);
      if (reason) break;
    }
    if (reason) dropped.push({ item: c, reason });
    else {
      kept.push(c);
      seen.push(p);
    }
  }
  return { kept, dropped };
}
