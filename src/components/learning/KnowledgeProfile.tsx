'use client';

import Link from 'next/link';
import { useState, useSyncExternalStore } from 'react';
import { RichText } from '@/components/guide/RichText';
import { resetObjectives } from '@/lib/learning/history';
import { profileFor, reviewPriorities, sessionsFor, statusCounts, STATUS_LABEL, type ProfileRow } from '@/lib/learning/mastery';
import { HistoryStorageError, historyLoadError, updateHistory } from '@/lib/learning/store';
import { sourceObjectives, type TrackedObjective } from '@/lib/objectives';
import type { QuizSource } from '@/lib/quizFile';
import { evidenceText, formatDate, MODE_LABEL, STATUS_ORDER, STATUS_STYLE, StatusChip } from './StatusChip';
import { useHistory } from './useHistory';

const noop = () => () => {};

/**
 * Knowledge profile for one guide or quiz: where the learner stands per
 * objective, what to review first, and how scores moved over time. Simple
 * at the top; the full objective table is one click away.
 */
export function KnowledgeProfile({
  source,
  onReview,
  onPractice,
}: {
  source: QuizSource;
  onReview?: (o: TrackedObjective) => void;
  onPractice: (mode: 'targeted' | 'retention') => void;
}) {
  const history = useHistory();
  const [now] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const rows = profileFor(history, sourceObjectives(source), now);
  const ids = new Set(rows.map((r) => r.historyId));
  const sessions = sessionsFor(history, ids);
  const counts = statusCounts(rows);
  const priorities = reviewPriorities(rows).slice(0, 5);
  const hydrated = useSyncExternalStore(noop, () => true, () => false);
  const loadError = hydrated ? historyLoadError() : null;
  const fresh = sessions.reduce((a, s) => ({ n: a.n + s.fresh, c: a.c + s.freshCorrect }), { n: 0, c: 0 });
  const strongCount = counts.demonstrated + counts.retention;

  if (rows.length === 0) {
    return <p className="rounded-xl border border-gray-200 bg-surface p-6 text-sm text-gray-600">This file has no learning objectives to track.</p>;
  }

  const reset = () => {
    if (!window.confirm('Forget all progress on these objectives? This cannot be undone (export your progress first to keep a copy).')) return;
    try {
      updateHistory((h) => resetObjectives(h, ids, Date.now()));
    } catch (e) {
      setError(e instanceof HistoryStorageError ? e.message : 'Progress could not be reset.');
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4" data-testid="knowledge-profile">
      {loadError ? (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900" role="alert">
          {loadError}
        </p>
      ) : null}
      <section className="rounded-xl border border-gray-200 bg-surface p-4 sm:p-6">
        <h2 className="text-lg font-bold text-gray-900">Your progress</h2>
        {sessions.length === 0 ? (
          <p className="mt-1 text-sm text-gray-600" data-testid="profile-empty">
            No assessments yet. Take a comprehensive quiz first: it shows which objectives you know and which need work.
          </p>
        ) : (
          <p className="mt-1 text-sm text-gray-600" data-testid="profile-summary">
            {sessions.length} assessment{sessions.length === 1 ? '' : 's'} ·{' '}
            {fresh.n > 0 ? `${Math.round((fresh.c / fresh.n) * 100)}% on questions you hadn't seen before (${fresh.c}/${fresh.n})` : 'no new questions yet'}
          </p>
        )}
        <div className="mt-3 flex h-2.5 overflow-hidden rounded bg-gray-100" aria-hidden>
          {STATUS_ORDER.map((s) =>
            counts[s] ? <div key={s} className={STATUS_STYLE[s].bar} style={{ width: `${(counts[s] / rows.length) * 100}%` }} /> : null,
          )}
        </div>
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
          {STATUS_ORDER.map((s) => (
            <li key={s} className="flex items-center gap-1.5" data-testid={`count-${s}`}>
              <span className={`inline-block h-2 w-2 rounded-full ${STATUS_STYLE[s].bar}`} />
              {STATUS_LABEL[s]}: <span className="font-semibold text-gray-800">{counts[s]}</span>
            </li>
          ))}
        </ul>
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onPractice('targeted')}
            disabled={sessions.length === 0}
            data-testid="profile-targeted"
            className="rounded-lg bg-brand-500 px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
          >
            Practice weak objectives
          </button>
          <button
            type="button"
            onClick={() => onPractice('retention')}
            disabled={strongCount === 0}
            className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            Retention check ({strongCount})
          </button>
        </div>
      </section>

      {priorities.length > 0 ? (
        <section className="rounded-xl border border-gray-200 bg-surface p-4 sm:p-6" data-testid="review-priorities">
          <h3 className="text-sm font-semibold text-gray-900">Review first</h3>
          <ol className="mt-2 space-y-2">
            {priorities.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start gap-2 rounded-lg border border-gray-200 p-2.5 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-gray-900">
                    <RichText text={r.text} />
                  </p>
                  <p className="mt-0.5 text-xs text-gray-500">
                    {r.lecture} · {evidenceText(r.stats)}
                  </p>
                </div>
                <StatusChip status={r.stats.status} />
                {onReview && r.answer ? (
                  <button type="button" onClick={() => onReview(r)} className="text-xs font-medium text-brand-700 underline" data-testid="review-objective">
                    Review in guide
                  </button>
                ) : null}
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {sessions.length > 0 ? (
        <section className="rounded-xl border border-gray-200 bg-surface p-4 sm:p-6" data-testid="progress-over-time">
          <h3 className="text-sm font-semibold text-gray-900">Over time</h3>
          <p className="mt-0.5 text-xs text-gray-500">
            The bar is your score on questions you were seeing for the first time: the fairest measure of understanding. Repeats (like retrying
            missed questions) are shown but count for less.
          </p>
          <ul className="mt-2 space-y-1.5">
            {sessions
              .slice(-12)
              .reverse()
              .map((s) => (
                <li key={s.id} className="grid grid-cols-[4.5rem_6.5rem_1fr_auto] items-center gap-2 text-xs">
                  <span className="text-gray-500">{formatDate(s.at)}</span>
                  <span className="text-gray-700">{MODE_LABEL[s.mode]}</span>
                  <span className="h-2 overflow-hidden rounded bg-gray-100">
                    <span className="block h-full bg-brand-500" style={{ width: `${(s.freshPct ?? 0) * 100}%` }} />
                  </span>
                  <span className="text-right text-gray-700">
                    {s.freshPct !== null ? `${Math.round(s.freshPct * 100)}% new (${s.freshCorrect}/${s.fresh})` : 'repeats only'}
                    <span className="text-gray-500">
                      {' '}
                      · {s.correct}/{s.total} overall
                    </span>
                  </span>
                </li>
              ))}
          </ul>
        </section>
      ) : null}

      <details className="rounded-xl border border-gray-200 bg-surface p-4 sm:p-6">
        <summary className="cursor-pointer text-sm font-semibold text-gray-900">All objectives ({rows.length})</summary>
        <ObjectiveTable rows={rows} onReview={onReview} />
      </details>

      <p className="text-xs text-gray-500">
        Progress is stored only in this browser: objective names, the questions you&apos;ve answered and whether you got them right. Never your PDFs.{' '}
        <Link href="/progress" className="text-brand-700 underline">
          Export, import, or delete it
        </Link>
        {' · '}
        <button type="button" onClick={reset} className="text-brand-700 underline" data-testid="reset-guide-progress">
          Reset progress for these objectives
        </button>
      </p>
      {error ? (
        <p className="text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function ObjectiveTable({ rows, onReview }: { rows: ProfileRow[]; onReview?: (o: TrackedObjective) => void }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full text-left text-xs" data-testid="objective-table">
        <thead className="text-gray-500">
          <tr>
            <th className="py-1 pr-2 font-medium">Objective</th>
            <th className="py-1 pr-2 font-medium">Status</th>
            <th className="py-1 pr-2 font-medium">Evidence</th>
            <th className="py-1 pr-2 font-medium">Last assessed</th>
            <th className="py-1 font-medium">Reviewed</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t border-gray-100 align-top">
              <td className="py-1.5 pr-2 text-gray-900">
                <span className="text-gray-500">{r.lecture} · </span>
                <RichText text={r.text} />
                {onReview && r.answer ? (
                  <button type="button" onClick={() => onReview(r)} className="ml-1 text-brand-700 underline">
                    review
                  </button>
                ) : null}
              </td>
              <td className="py-1.5 pr-2">
                <StatusChip status={r.stats.status} />
              </td>
              <td className="py-1.5 pr-2 text-gray-700">{evidenceText(r.stats)}</td>
              <td className="py-1.5 pr-2 text-gray-700">{formatDate(r.stats.lastAssessedAt)}</td>
              <td className="py-1.5 text-gray-700">{formatDate(r.stats.reviewedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
