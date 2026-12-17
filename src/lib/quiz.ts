import type { Letter, Mcq } from './guide-schema';
import type { QuizSource } from './quizFile';
import type { BankQuestion } from './learning/history';
import { LETTERS } from './guide-schema';
import { lectureObjectives, mcqId, mcqObjective, type TrackedObjective } from './objectives';
import { mulberry32, shuffleInPlace } from './shuffle';

export type QuizItem = {
  /** `${lecture}:${index}` for the source's questions, `b:${id}` for AI-written practice questions. */
  key: string;
  /** Stable question id (see lib/ids.ts). */
  qid: string;
  lectureIndex: number;
  lecture: string;
  lectureTitle: string;
  /** 1-based number in the lecture's question list (0 for practice questions). */
  number: number;
  mcq: Mcq;
  /** Id the learner's history uses for this question's objective (null if it has none). */
  objectiveId: string | null;
  objective: TrackedObjective | null;
  origin: 'source' | 'adaptive';
};
export type QuizAnswer = { key: string; picked: Letter; correct: boolean };

/** Every source question in the chosen lectures, in order. `aliases` maps objective ids to history ids. */
export function sourceItems(guide: QuizSource, lectures: number[], aliases?: Map<string, string>): QuizItem[] {
  const items: QuizItem[] = [];
  guide.lectures.forEach((l, li) => {
    if (!lectures.includes(li)) return;
    const objectives = lectureObjectives(l, li);
    const hasList = (l.objectives ?? []).length > 0;
    l.mcqs.forEach((mcq, qi) => {
      const objective = mcqObjective(objectives, mcq, hasList);
      items.push({
        key: `${li}:${qi}`,
        qid: mcqId(mcq),
        lectureIndex: li,
        lecture: l.shortTitle,
        lectureTitle: l.title,
        number: qi + 1,
        mcq,
        objectiveId: objective ? (aliases?.get(objective.id) ?? objective.id) : null,
        objective,
        origin: 'source',
      });
    });
  });
  return items;
}

/** AI-written practice questions for objectives in these lectures. */
export function bankItems(bank: BankQuestion[], objectives: Array<TrackedObjective & { historyId: string }>): QuizItem[] {
  const byId = new Map(objectives.map((o) => [o.historyId, o]));
  return bank.flatMap((b) => {
    const o = byId.get(b.o);
    if (!o) return [];
    return [bankItem(b, o)];
  });
}

export function bankItem(b: BankQuestion, o: TrackedObjective & { historyId: string }): QuizItem {
  return {
    key: `b:${b.id}`,
    qid: b.id,
    lectureIndex: o.lectureIndex,
    lecture: o.lecture,
    lectureTitle: o.lectureTitle,
    number: 0,
    mcq: { stem: b.stem, options: b.options, answer: b.answer, rationale: b.rationale, objectiveRef: o.index, id: b.id },
    objectiveId: o.historyId,
    objective: o,
    origin: 'adaptive',
  };
}

/** "CKD #4" for source questions; AI-written practice questions are labeled as such. */
export function itemLabel(it: QuizItem): string {
  return it.origin === 'adaptive' ? `${it.lecture} · new practice question` : `${it.lecture} #${it.number}`;
}

export function buildQuiz(guide: QuizSource, opts: { lectures: number[]; shuffle: boolean; only?: Set<string>; seed?: number }): QuizItem[] {
  const items = sourceItems(guide, opts.lectures).filter((it) => !opts.only || opts.only.has(it.key));
  if (opts.shuffle) shuffleInPlace(items, mulberry32(opts.seed ?? Date.now()));
  return items;
}

export function orderItems(items: QuizItem[], shuffle: boolean, seed = Date.now()): QuizItem[] {
  const out = [...items];
  if (shuffle) return shuffleInPlace(out, mulberry32(seed));
  // Source order: by lecture, its questions in number order, then its practice questions by objective.
  return out.sort(
    (a, b) =>
      a.lectureIndex - b.lectureIndex ||
      Number(a.origin === 'adaptive') - Number(b.origin === 'adaptive') ||
      (a.origin === 'source'
        ? a.number - b.number
        : (a.objective?.index ?? 1e6) - (b.objective?.index ?? 1e6) || a.qid.localeCompare(b.qid)),
  );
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
