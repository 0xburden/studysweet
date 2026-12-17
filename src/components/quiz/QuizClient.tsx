'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, useSyncExternalStore } from 'react';
import { getSavedQuiz, parseOpenedFile, quizFromGuides, setSavedQuiz, type QuizFile } from '@/lib/quizFile';
import { KnowledgeProfile } from '@/components/learning/KnowledgeProfile';
import type { AssessmentMode } from '@/lib/learning/history';
import { QuizRunner } from './QuizRunner';

const subscribe = () => () => {};

/**
 * Standalone quiz page: open an exported quiz (.json), or a saved study
 * guide (.json), and take the quiz. Everything runs in the browser.
 */
export function QuizClient() {
  const stored = useSyncExternalStore(subscribe, getSavedQuiz, () => undefined);
  const [opened, setOpened] = useState<QuizFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [runKey, setRunKey] = useState(0);
  const [view, setView] = useState<'quiz' | 'progress'>('quiz');
  const [quizMode, setQuizMode] = useState<AssessmentMode>('comprehensive');
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const quiz = opened ?? stored;

  const open = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      const parsed = parseOpenedFile(await file.text());
      const q = parsed.kind === 'quiz' ? parsed.quiz : quizFromGuides(parsed.bundle.guides);
      if (q.lectures.length === 0) throw new Error('That guide has no practice questions.');
      setSavedQuiz(q);
      setOpened(q);
      setRunKey((k) => k + 1);
      setView('quiz');
      setQuizMode('comprehensive');
      router.replace('/quiz');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const picker = (
    <input
      ref={input}
      type="file"
      accept="application/json,.json"
      hidden
      data-testid="quiz-file-input"
      onChange={(e) => {
        void open(e.target.files?.[0]);
        e.target.value = '';
      }}
    />
  );

  if (quiz === undefined) return <div className="mx-auto max-w-2xl px-4 py-10 text-sm text-gray-500">Loading…</div>;

  if (!quiz) {
    return (
      <div className="mx-auto max-w-xl px-4 py-10">
        <h1 className="text-2xl font-bold text-gray-900">Take a quiz</h1>
        <p className="mt-1 text-sm text-gray-600">
          Open a quiz you exported (<code className="text-xs">.quiz.json</code>) or a saved study guide (<code className="text-xs">.json</code>).
          It runs entirely in your browser.
        </p>
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            void open(e.dataTransfer.files[0]);
          }}
          className={`mt-6 flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-10 text-center ${
            over ? 'border-brand-500 bg-brand-50' : 'border-brand-200 bg-surface'
          }`}
        >
          <p className="text-sm text-gray-700">Drop a quiz file here</p>
          <p className="my-1 text-xs text-gray-500">or</p>
          <button
            type="button"
            onClick={() => input.current?.click()}
            className="rounded-md bg-brand-100 px-3 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-200"
          >
            Choose file
          </button>
          {picker}
        </div>
        {error ? (
          <p className="mt-3 text-sm text-red-700" role="alert">
            {error}
          </p>
        ) : null}
        <p className="mt-6 text-sm text-gray-600">
          No quiz yet?{' '}
          <Link href="/" className="font-medium text-brand-700 underline">
            Make a study guide
          </Link>{' '}
          and use <span className="font-medium">Export quiz</span>.
        </p>
      </div>
    );
  }

  const total = quiz.lectures.reduce((n, l) => n + l.mcqs.length, 0);
  return (
    <div className="mx-auto max-w-3xl px-3 py-5 sm:px-4" data-testid="quiz-page">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-lg font-bold text-gray-900" data-testid="quiz-title">
            {quiz.title}
          </h1>
          <p className="text-xs text-gray-500">
            {total} questions · {quiz.lectures.length} lecture{quiz.lectures.length === 1 ? '' : 's'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => input.current?.click()}
          className="shrink-0 rounded-lg border border-gray-300 bg-surface px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"
        >
          Open another
        </button>
        {picker}
      </div>
      {error ? (
        <p className="mb-3 text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : null}
      <div role="tablist" className="mb-4 inline-flex rounded-lg border border-gray-300 bg-surface p-0.5">
        {(['quiz', 'progress'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={view === t}
            data-testid={`tab-${t}`}
            onClick={() => setView(t)}
            className={`rounded-md px-3 py-1 text-sm font-medium ${view === t ? 'bg-brand-500 text-white' : 'text-gray-700 hover:bg-gray-100'}`}
          >
            {t === 'quiz' ? 'Quiz' : 'Progress'}
          </button>
        ))}
      </div>
      {view === 'progress' ? (
        <KnowledgeProfile
          source={quiz}
          onPractice={(m) => {
            setQuizMode(m);
            setRunKey((k) => k + 1);
            setView('quiz');
          }}
        />
      ) : (
        <QuizRunner key={runKey} guide={quiz} initialMode={quizMode} />
      )}
    </div>
  );
}
