import type { Letter, Mcq } from './guide-schema';
import type { QuizSource } from './quizFile';
import { LETTERS } from './guide-schema';
import { mulberry32, shuffleInPlace } from './shuffle';

export type QuizItem = { key: string; lectureIndex: number; lecture: string; number: number; mcq: Mcq };
export type QuizAnswer = { key: string; picked: Letter; correct: boolean };

export function buildQuiz(guide: QuizSource, opts: { lectures: number[]; shuffle: boolean; only?: Set<string>; seed?: number }): QuizItem[] {
  const items: QuizItem[] = [];
  guide.lectures.forEach((l, li) => {
    if (!opts.lectures.includes(li)) return;
    l.mcqs.forEach((mcq, qi) => {
      const key = `${li}:${qi}`;
      if (opts.only && !opts.only.has(key)) return;
      items.push({ key, lectureIndex: li, lecture: l.shortTitle, number: qi + 1, mcq });
    });
  });
  if (opts.shuffle) shuffleInPlace(items, mulberry32(opts.seed ?? Date.now()));
  return items;
}

/** Map a key press to an answer letter: 1–4 or A–D (case-insensitive). */
export function keyToLetter(key: string): Letter | null {
  const k = key.toUpperCase();
  if ((LETTERS as readonly string[]).includes(k)) return k as Letter;
  const n = Number(key);
  if (Number.isInteger(n) && n >= 1 && n <= 4) return LETTERS[n - 1];
  return null;
}

export function scoreQuiz(items: QuizItem[], answers: QuizAnswer[]) {
  const byKey = new Map(answers.map((a) => [a.key, a]));
  const perLecture = new Map<number, { name: string; correct: number; total: number }>();
  let correct = 0;
  for (const it of items) {
    const a = byKey.get(it.key);
    const s = perLecture.get(it.lectureIndex) ?? { name: it.lecture, correct: 0, total: 0 };
    s.total++;
    if (a?.correct) {
      s.correct++;
      correct++;
    }
    perLecture.set(it.lectureIndex, s);
  }
  const missed = items.filter((it) => !byKey.get(it.key)?.correct);
  const lectures = [...perLecture.entries()].sort((a, b) => a[0] - b[0]).map(([, s]) => s);
  return { correct, total: items.length, perLecture: lectures, missed };
}
