import { LETTERS, type Letter } from './guide-schema';

/** cyrb53-style 32-bit string hash (deterministic, fast, non-crypto). */
export function hashString(s: string): number {
  let h1 = 0xdeadbeef ^ 0;
  let h2 = 0x41c6ce57 ^ 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h1 ^ h2) >>> 0;
}

/** mulberry32 seeded PRNG returning floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffleInPlace<T>(arr: T[], rand: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export type LetteredOptions = { options: string[]; answer: Letter };

/** Shuffle one question's 4 options; returns the options and the correct letter. */
export function shuffleOptions(correct: string, distractors: string[], rand: () => number): LetteredOptions {
  const items = [
    { text: correct, ok: true },
    ...distractors.map((text) => ({ text, ok: false })),
  ];
  shuffleInPlace(items, rand);
  const idx = items.findIndex((x) => x.ok);
  return { options: items.map((x) => x.text), answer: LETTERS[idx] };
}

/** Max deviation of per-letter counts from the ideal n/4. */
export function imbalance(answers: Letter[]): number {
  const counts = LETTERS.map((l) => answers.filter((a) => a === l).length);
  const ideal = answers.length / 4;
  return Math.max(...counts.map((c) => Math.abs(c - ideal)));
}

/** True when every letter count is within ±1 of n/4 (rounded bounds). */
export function isBalanced(answers: Letter[]): boolean {
  const n = answers.length;
  const lo = Math.floor(n / 4) - 1;
  const hi = Math.ceil(n / 4) + 1;
  return LETTERS.every((l) => {
    const c = answers.filter((a) => a === l).length;
    return c >= lo && c <= hi;
  });
}

/**
 * Assign letters to a lecture's MCQs: shuffle with a seed derived from
 * `seedKey`, and try successive seeds (up to `maxTries`) keeping the most
 * balanced assignment.
 */
export function assignBalancedLetters(
  questions: Array<{ correct: string; distractors: string[] }>,
  seedKey: string,
  maxTries = 200,
): LetteredOptions[] {
  const base = hashString(seedKey);
  let best: LetteredOptions[] = [];
  let bestScore = Infinity;
  for (let t = 0; t < maxTries; t++) {
    const rand = mulberry32((base + t * 0x9e3779b1) >>> 0);
    const result = questions.map((q) => shuffleOptions(q.correct, q.distractors, rand));
    const answers = result.map((r) => r.answer);
    const score = imbalance(answers);
    if (score < bestScore) {
      best = result;
      bestScore = score;
    }
    if (isBalanced(answers) && score <= 1) break;
  }
  return best;
}
