'use client';

import { RichText } from '@/components/guide/RichText';
import { StatusChip } from '@/components/learning/StatusChip';
import type { AssessmentMode } from '@/lib/learning/history';
import type { ProfileRow } from '@/lib/learning/mastery';
import type { TrackedObjective } from '@/lib/objectives';
import { itemLabel, type QuizAnswer, type QuizItem } from '@/lib/quiz';
import { stripEmphasis } from '@/lib/richtext';

type Group = { key: string; objective: TrackedObjective | null; row: ProfileRow | null; items: QuizItem[]; correct: number };

/**
 * Results with something to act on: the score, how each objective went,
 * and a review sheet of missed questions grouped by objective, with links
 * to the guide section.
 */
export function ScoreSummary({
  correct,
  total,
  perLecture,
  missed,
  items,
  answers,
  mode,
  fresh,
  rows,
  saveError,
  onReview,
  onRetryMissed,
  onTargeted,
  onRestart,
}: {
  correct: number;
  total: number;
  perLecture: Array<{ name: string; correct: number; total: number }>;
  missed: QuizItem[];
  items: QuizItem[];
  answers: QuizAnswer[];
  mode: AssessmentMode;
  /** Question ids answered for the first time in this session. */
  fresh: Set<string>;
  rows: ProfileRow[];
  saveError: string | null;
  onReview?: (o: TrackedObjective) => void;
  onRetryMissed: () => void;
  onTargeted?: () => void;
  onRestart: () => void;
}) {
  const pct = total ? Math.round((correct / total) * 100) : 0;
  const byKey = new Map(answers.map((a) => [a.key, a]));
  const freshItems = items.filter((it) => fresh.has(it.qid));
  const freshCorrect = freshItems.filter((it) => byKey.get(it.key)?.correct).length;
  const rowById = new Map(rows.map((r) => [r.historyId, r]));

  const groups = new Map<string, Group>();
  for (const it of items) {
    const key = it.objectiveId ?? `lecture:${it.lectureIndex}`;
    const g = groups.get(key) ?? { key, objective: it.objective, row: it.objectiveId ? (rowById.get(it.objectiveId) ?? null) : null, items: [], correct: 0 };
    g.items.push(it);
    if (byKey.get(it.key)?.correct) g.correct++;
    groups.set(key, g);
  }
  const ordered = [...groups.values()].sort((a, b) => a.correct / a.items.length - b.correct / b.items.length || b.items.length - a.items.length);
  const missedKeys = new Set(missed.map((m) => m.key));
  const reviewGroups = ordered.filter((g) => g.items.some((it) => missedKeys.has(it.key)));

  return (
    <div className="rounded-xl border border-gray-200 bg-surface p-4 sm:p-6" data-testid="score-summary">
      <h2 className="text-lg font-bold text-gray-900">
        {correct} / {total} correct <span className="text-brand-700">({pct}%)</span>
      </h2>
      {mode === 'retry' ? (
        <p className="mt-1 text-xs text-gray-600" data-testid="repeat-note">
          You&apos;d seen these questions before, so they count as repeat practice and weigh less in your progress than new questions.
        </p>
      ) : freshItems.length > 0 && freshItems.length < total ? (
        <p className="mt-1 text-xs text-gray-600">
          {freshCorrect}/{freshItems.length} on questions you hadn&apos;t seen before; repeats count for less.
        </p>
      ) : null}
      {saveError ? (
        <p className="mt-2 rounded bg-red-50 px-2 py-1 text-xs text-red-900" role="alert">
          {saveError}
        </p>
      ) : null}
      {perLecture.length > 1 ? (
        <ul className="mt-3 grid gap-1 text-sm sm:grid-cols-2">
          {perLecture.map((s, i) => (
            <li key={i} className="flex justify-between rounded bg-gray-50 px-2 py-1">
              <span>{s.name}</span>
              <span className="font-semibold">
                {s.correct}/{s.total}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2">
        {missed.length > 0 ? (
          <button
            type="button"
            onClick={onRetryMissed}
            data-testid="retry-missed"
            className="rounded-lg bg-brand-500 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-600"
          >
            Retry missed ({missed.length})
          </button>
        ) : null}
        {onTargeted ? (
          <button
            type="button"
            onClick={onTargeted}
            data-testid="practice-weak"
            className="rounded-lg border border-brand-500 px-4 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50"
          >
            Practice weak objectives (new questions)
          </button>
        ) : null}
        <button type="button" onClick={onRestart} className="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50">
          New quiz
        </button>
      </div>

      {ordered.some((g) => g.objective) ? (
        <details className="mt-5" open={ordered.length <= 12} data-testid="objective-breakdown">
          <summary className="cursor-pointer text-sm font-semibold text-gray-900">By objective</summary>
          <ul className="mt-2 space-y-1">
            {ordered.map((g) => (
              <li key={g.key} className="flex items-start gap-2 text-sm">
                <span className="w-10 shrink-0 text-right font-semibold tabular-nums text-gray-800">
                  {g.correct}/{g.items.length}
                </span>
                <span className="min-w-0 flex-1 text-gray-800">
                  {g.objective ? <RichText text={g.objective.text} /> : <span className="text-gray-500">{g.items[0].lecture}: other questions</span>}
                </span>
                {g.row ? <StatusChip status={g.row.stats.status} /> : null}
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-xs text-gray-500">
            The label is your standing across all your assessments, not just this one: one right or wrong answer is never treated as proof either way.
          </p>
        </details>
      ) : null}

      {reviewGroups.length > 0 ? (
        <section className="mt-6" data-testid="review-sheet">
          <h3 className="text-sm font-semibold text-gray-900">Review what you missed</h3>
          <div className="mt-2 space-y-4">
            {reviewGroups.map((g) => (
              <div key={g.key} className="rounded-lg border border-gray-200 p-3">
                <div className="flex flex-wrap items-start gap-2">
                  <p className="min-w-0 flex-1 text-sm font-semibold text-gray-900">
                    {g.objective ? <RichText text={g.objective.text} /> : `${g.items[0].lecture}: other questions`}
                  </p>
                  {g.row ? <StatusChip status={g.row.stats.status} /> : null}
                  {onReview && g.objective?.answer ? (
                    <button
                      type="button"
                      onClick={() => onReview(g.row ?? g.objective!)}
                      className="text-xs font-medium text-brand-700 underline"
                      data-testid="open-in-guide"
                    >
                      Open in guide
                    </button>
                  ) : null}
                </div>
                {g.objective?.answer ? (
                  <details className="mt-1 text-sm">
                    <summary className="cursor-pointer text-xs text-gray-600">What the guide says</summary>
                    <p className="mt-1 text-gray-800">
                      <RichText text={g.objective.answer} />
                    </p>
                  </details>
                ) : null}
                <ol className="mt-2 space-y-2">
                  {g.items
                    .filter((it) => missedKeys.has(it.key))
                    .map((m) => {
                      const pickedLetter = byKey.get(m.key)?.picked;
                      return (
                        <li key={m.key} className="border-t border-gray-100 pt-2 text-sm">
                          <p className="text-xs text-gray-500">{itemLabel(m)}</p>
                          <p className="font-medium">
                            <RichText text={stripEmphasis(m.mcq.stem)} />
                          </p>
                          {pickedLetter ? (
                            <p className="mt-1 text-red-700">
                              <span className="font-semibold">Your answer {pickedLetter}.</span>{' '}
                              <RichText text={stripEmphasis(m.mcq.options['ABCD'.indexOf(pickedLetter)])} />
                            </p>
                          ) : null}
                          <p className="mt-0.5 text-green-800">
                            <span className="font-semibold">{m.mcq.answer}.</span>{' '}
                            <RichText text={stripEmphasis(m.mcq.options['ABCD'.indexOf(m.mcq.answer)])} />
                          </p>
                          <p className="mt-0.5 text-gray-600">
                            <RichText text={m.mcq.rationale} />
                          </p>
                        </li>
                      );
                    })}
                </ol>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
