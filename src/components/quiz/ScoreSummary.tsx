'use client';

import { RichText } from '@/components/guide/RichText';
import { stripEmphasis } from '@/lib/richtext';
import type { QuizItem } from '@/lib/quiz';

export function ScoreSummary({
  correct,
  total,
  perLecture,
  missed,
  onRetryMissed,
  onRestart,
}: {
  correct: number;
  total: number;
  perLecture: Array<{ name: string; correct: number; total: number }>;
  missed: QuizItem[];
  onRetryMissed: () => void;
  onRestart: () => void;
}) {
  const pct = total ? Math.round((correct / total) * 100) : 0;
  return (
    <div className="rounded-xl border border-gray-200 bg-surface p-4 sm:p-6" data-testid="score-summary">
      <h2 className="text-lg font-bold text-gray-900">
        {correct} / {total} correct <span className="text-brand-700">({pct}%)</span>
      </h2>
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
        <button type="button" onClick={onRestart} className="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50">
          New quiz
        </button>
      </div>
      {missed.length > 0 ? (
        <>
          <h3 className="mt-6 text-sm font-semibold text-gray-900">Missed questions</h3>
          <ol className="mt-2 space-y-3">
            {missed.map((m) => (
              <li key={m.key} className="rounded-lg border border-gray-200 p-3 text-sm">
                <p className="text-xs text-gray-500">
                  {m.lecture} #{m.number}
                </p>
                <p className="font-medium">
                  <RichText text={stripEmphasis(m.mcq.stem)} />
                </p>
                <p className="mt-1 text-green-800">
                  <span className="font-semibold">{m.mcq.answer}.</span>{' '}
                  <RichText text={stripEmphasis(m.mcq.options['ABCD'.indexOf(m.mcq.answer)])} />
                </p>
                <p className="mt-0.5 text-gray-600">
                  <RichText text={m.mcq.rationale} />
                </p>
              </li>
            ))}
          </ol>
        </>
      ) : null}
    </div>
  );
}
