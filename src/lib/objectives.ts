import { LETTERS, type Guide, type Mcq } from './guide-schema';
import { lectureObjectiveIds, objectiveId, questionId } from './ids';
import type { QuizSource } from './quizFile';

/** A learning objective as the learner-progress features see it. */
export type TrackedObjective = {
  id: string;
  text: string;
  /** The guide's answer for this objective (null for quiz files: they carry no study content). */
  answer: string | null;
  /** Lecture short title (display) and full title (identity). */
  lecture: string;
  lectureTitle: string;
  lectureIndex: number;
  /** 0-based position in the lecture's objective list (for "Objective 3" labels and guide anchors). */
  index: number;
};

type SourceLecture = QuizSource['lectures'][number];

export function correctText(mcq: Pick<Mcq, 'options' | 'answer'>): string {
  return mcq.options[LETTERS.indexOf(mcq.answer)] ?? '';
}

/** A question's stable id: stored, or derived from stem + correct option. */
export function mcqId(mcq: Mcq): string {
  return mcq.id ?? questionId(mcq.stem, correctText(mcq));
}

/**
 * The lecture's objectives with stable ids. Older quiz exports have no
 * objective list: their questions' objectiveRefs become "Objective N"
 * placeholders (still stable, because the export never changes).
 */
export function lectureObjectives(lecture: SourceLecture, lectureIndex: number): TrackedObjective[] {
  const base = { lecture: lecture.shortTitle, lectureTitle: lecture.title, lectureIndex };
  const objs = lecture.objectives ?? [];
  if (objs.length > 0) {
    const computed = lectureObjectiveIds(lecture.title, objs.map((o) => o.objective));
    return objs.map((o, i) => ({
      ...base,
      id: o.id ?? computed[i],
      text: o.objective,
      answer: o.answer && o.answer.trim() ? o.answer : null,
      index: i,
    }));
  }
  const refs = [...new Set(lecture.mcqs.map((m) => m.objectiveRef).filter((r): r is number => r !== null && r >= 0))].sort((a, b) => a - b);
  return refs.map((r) => ({ ...base, id: objectiveId(lecture.title, `#${r + 1}`), text: `Objective ${r + 1}`, answer: null, index: r }));
}

/** The objective a question tests (via objectiveRef), or null. */
export function mcqObjective(objectives: TrackedObjective[], mcq: Mcq, hasList: boolean): TrackedObjective | null {
  if (mcq.objectiveRef === null) return null;
  return hasList ? (objectives[mcq.objectiveRef] ?? null) : (objectives.find((o) => o.index === mcq.objectiveRef) ?? null);
}

export function sourceObjectives(src: QuizSource): TrackedObjective[] {
  return src.lectures.flatMap((l, i) => lectureObjectives(l, i));
}

/** Fill in missing stored ids (older guides). Ids are deterministic, so this is idempotent. */
export function withStableIds<T extends Guide>(guide: T): T {
  return {
    ...guide,
    lectures: guide.lectures.map((l) => ({
      ...l,
      objectives: objectiveIdsFor(l).map((id, i) => ({ ...l.objectives[i], id })),
      mcqs: l.mcqs.map((m) => ({ ...m, id: mcqId(m) })),
    })),
  };
}

/** Each objective's id: stored, else computed (same as at generation time). */
export function objectiveIdsFor(lecture: { title: string; objectives: Array<{ objective: string; id?: string }> }): string[] {
  const computed = lectureObjectiveIds(lecture.title, lecture.objectives.map((o) => o.objective));
  return lecture.objectives.map((o, i) => o.id ?? computed[i]);
}

/** DOM id of an objective's row in the guide viewer (navigation target for "Review"). */
export function objectiveAnchor(id: string): string {
  return `objective-${id}`;
}
