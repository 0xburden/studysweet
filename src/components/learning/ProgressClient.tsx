'use client';

import Link from 'next/link';
import { useRef, useState, useSyncExternalStore } from 'react';
import { saveBlob } from '@/lib/api';
import { profileFor, sessionsFor } from '@/lib/learning/mastery';
import { deleteHistory, exportHistoryJson, historyLoadError, importHistoryFile, progressFilename } from '@/lib/learning/store';
import type { TrackedObjective } from '@/lib/objectives';
import { ObjectiveTable } from './KnowledgeProfile';
import { formatDate, MODE_LABEL } from './StatusChip';
import { useHistory } from './useHistory';

const subscribe = () => () => {};

/**
 * Everything the learner has stored, across all guides and quizzes, and
 * the controls to export, import (merge), or delete it.
 */
export function ProgressClient() {
  const history = useHistory();
  const hydrated = useSyncExternalStore(subscribe, () => true, () => false);
  const [now] = useState(() => Date.now());
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);

  // Objectives as recorded (labels only), grouped by lecture.
  const lectures = [...new Set(Object.values(history.objectives).map((m) => m.lecture))].sort();
  const objectives: TrackedObjective[] = Object.entries(history.objectives).map(([id, m]) => ({
    id,
    text: m.text || 'Untitled objective',
    answer: null,
    lecture: m.lecture,
    lectureTitle: m.lecture,
    lectureIndex: lectures.indexOf(m.lecture),
    index: 0,
  }));
  objectives.sort((a, b) => a.lectureIndex - b.lectureIndex || a.text.localeCompare(b.text));
  const rows = profileFor(history, objectives, now);
  const sessions = sessionsFor(history, new Set(objectives.map((o) => o.id)));
  const unseenBank = history.bank.filter((b) => !history.questions[b.id]).length;
  const loadError = hydrated ? historyLoadError() : null;

  const onImport = async (file: File | undefined) => {
    if (!file) return;
    setMessage(null);
    try {
      await importHistoryFile(file);
      setMessage({ ok: true, text: 'Imported and merged with the progress already in this browser.' });
    } catch (e) {
      setMessage({ ok: false, text: (e as Error).message });
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4 px-4 py-8" data-testid="progress-page">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Your progress</h1>
        <p className="mt-1 text-sm text-gray-600">
          Progress is saved in <span className="font-medium">this browser only</span>. It holds objective names, the questions you&apos;ve
          answered (so new ones can be different), whether each answer was right, and practice questions written for you. It never
          holds your PDFs or study guides, and it isn&apos;t sent to the server; writing new questions sends only the guide text and
          already-seen questions for that one request.
        </p>
      </div>
      {loadError ? (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900" role="alert">
          {loadError}
        </p>
      ) : null}

      <section className="flex flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-surface p-4">
        <button
          type="button"
          onClick={() => saveBlob(new Blob([exportHistoryJson()], { type: 'application/json' }), progressFilename())}
          data-testid="export-progress"
          className="rounded-lg bg-brand-500 px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-600"
        >
          Export progress
        </button>
        <button
          type="button"
          onClick={() => input.current?.click()}
          className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"
        >
          Import progress
        </button>
        <input
          ref={input}
          type="file"
          accept="application/json,.json"
          hidden
          data-testid="import-progress"
          onChange={(e) => {
            void onImport(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          onClick={() => {
            if (window.confirm('Delete all learning history from this browser? This cannot be undone.')) {
              deleteHistory();
              setMessage({ ok: true, text: 'All learning history was deleted from this browser.' });
            }
          }}
          data-testid="delete-progress"
          className="ml-auto rounded-lg border border-red-500 px-3 py-1.5 text-sm text-red-700 hover:bg-red-50"
        >
          Delete all progress
        </button>
        {message ? (
          <p className={`w-full text-sm ${message.ok ? 'text-green-800' : 'text-red-700'}`} role="status" data-testid="progress-message">
            {message.text}
          </p>
        ) : null}
      </section>

      {!hydrated ? null : rows.length === 0 ? (
        <p className="rounded-xl border border-gray-200 bg-surface p-6 text-sm text-gray-600" data-testid="progress-empty">
          Nothing tracked yet. Take a quiz from a{' '}
          <Link href="/" className="text-brand-700 underline">
            study guide
          </Link>{' '}
          or a{' '}
          <Link href="/quiz" className="text-brand-700 underline">
            saved quiz
          </Link>
          , and your results will show up here.
        </p>
      ) : (
        <>
          <section className="rounded-xl border border-gray-200 bg-surface p-4 sm:p-6">
            <p className="text-sm text-gray-700">
              {rows.length} objectives across {lectures.length} lecture{lectures.length === 1 ? '' : 's'} · {sessions.length} assessment
              {sessions.length === 1 ? '' : 's'} · {unseenBank} unused practice question{unseenBank === 1 ? '' : 's'}
            </p>
            <p className="mt-1 text-xs text-gray-500">To practice, open the guide or quiz file these objectives come from and use its Progress or Quiz tab.</p>
            <ObjectiveTable rows={rows} />
          </section>
          <section className="rounded-xl border border-gray-200 bg-surface p-4 sm:p-6">
            <h2 className="text-sm font-semibold text-gray-900">Assessments</h2>
            <ul className="mt-2 space-y-1 text-xs">
              {[...sessions].reverse().map((s) => (
                <li key={s.id} className="grid grid-cols-[4.5rem_6.5rem_1fr_auto] gap-2">
                  <span className="text-gray-500">{formatDate(s.at)}</span>
                  <span className="text-gray-700">{MODE_LABEL[s.mode]}</span>
                  <span className="truncate text-gray-700">{s.title}</span>
                  <span className="text-right text-gray-700">
                    {s.correct}/{s.total}
                    {s.fresh ? ` · new ${s.freshCorrect}/${s.fresh}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
