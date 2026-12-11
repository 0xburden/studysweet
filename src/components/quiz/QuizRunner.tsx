'use client';

import { useEffect, useState } from 'react';
import type { Letter } from '@/lib/guide-schema';
import { quizNotes, type QuizSource } from '@/lib/quizFile';
import { QuizNotes } from './QuizNotes';
import { buildQuiz, keyToLetter, scoreQuiz, type QuizAnswer, type QuizItem } from '@/lib/quiz';
import { QuestionCard } from './QuestionCard';
import { ScoreSummary } from './ScoreSummary';

type Phase = 'setup' | 'running' | 'done';

/** Client-only quiz over the guide's MCQs (server-assigned letters). */
export function QuizRunner({ guide }: { guide: QuizSource }) {
  const withMcqs = guide.lectures.map((l, i) => ({ i, l })).filter(({ l }) => l.mcqs.length > 0);
  const notes = quizNotes(guide);
  const [phase, setPhase] = useState<Phase>('setup');
  const [scope, setScope] = useState<number[]>(withMcqs.map(({ i }) => i));
  const [shuffle, setShuffle] = useState(true);
  const [exam, setExam] = useState(false);
  const [items, setItems] = useState<QuizItem[]>([]);
  const [pos, setPos] = useState(0);
  const [answers, setAnswers] = useState<QuizAnswer[]>([]);

  const start = (only?: Set<string>) => {
    const next = buildQuiz(guide, { lectures: scope, shuffle, only });
    setItems(next);
    setAnswers([]);
    setPos(0);
    setPhase(next.length ? 'running' : 'setup');
  };

  const mode = exam ? 'exam' : 'feedback';
  const current = items[pos];
  const answerFor = (key: string) => answers.find((a) => a.key === key);
  const picked = current ? (answerFor(current.key)?.picked ?? null) : null;
  // No skipping: questions are answered in order, so the open question is at index answers.length.
  const frontier = Math.min(answers.length, Math.max(0, items.length - 1));

  const pick = (letter: Letter) => {
    if (!current) return;
    const key = current.key;
    const entry = { key, picked: letter, correct: letter === current.mcq.answer };
    setAnswers((prev) => {
      const existing = prev.find((a) => a.key === key);
      if (existing) {
        // Feedback mode locks the first answer; exam mode lets you change it until you finish.
        return exam ? prev.map((a) => (a.key === key ? entry : a)) : prev;
      }
      return [...prev, entry];
    });
  };
  const next = () => {
    if (!picked) return; // no skipping
    if (pos + 1 >= items.length) setPhase('done');
    else setPos(pos + 1);
  };
  const back = () => setPos((p) => Math.max(0, p - 1));
  const jump = (n: number) => {
    if (n >= 1 && n - 1 <= frontier) setPos(n - 1);
  };

  useEffect(() => {
    if (phase !== 'running') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      // Enter on a focused control (Back, Go, ...) keeps its native action; option buttons defer to "next".
      if (target?.tagName === 'BUTTON' && e.key === 'Enter' && !target.dataset.testid?.startsWith('option-')) return;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if ((e.key === 'Enter' || e.key === 'ArrowRight') && picked) {
        e.preventDefault();
        next();
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        back();
        return;
      }
      const l = keyToLetter(e.key);
      if (l && (exam || !picked)) {
        e.preventDefault();
        pick(l);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (withMcqs.length === 0) {
    return <p className="rounded-xl border border-gray-200 bg-surface p-6 text-sm text-gray-600">This guide has no practice questions.</p>;
  }

  if (phase === 'setup') {
    const count = guide.lectures.reduce((n, l, i) => n + (scope.includes(i) ? l.mcqs.length : 0), 0);
    return (
      <div className="mx-auto max-w-xl rounded-xl border border-gray-200 bg-surface p-4 sm:p-6" data-testid="quiz-setup">
        <h2 className="text-lg font-bold text-gray-900">Quiz yourself</h2>
        {withMcqs.length > 1 ? (
          <fieldset className="mt-3">
            <legend className="text-xs font-semibold text-gray-700">Lectures</legend>
            <div className="mt-1 space-y-1">
              {withMcqs.map(({ i, l }) => (
                <label key={i} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="accent-brand-500"
                    checked={scope.includes(i)}
                    onChange={(e) => setScope(e.target.checked ? [...scope, i].sort((a, b) => a - b) : scope.filter((x) => x !== i))}
                  />
                  {l.shortTitle} <span className="text-xs text-gray-500">({l.mcqs.length})</span>
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}
        <label className="mt-3 flex items-center gap-2 text-sm">
          <input type="checkbox" className="accent-brand-500" checked={shuffle} onChange={(e) => setShuffle(e.target.checked)} />
          Shuffle question order
        </label>
        <label className="mt-2 flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 accent-brand-500"
            checked={exam}
            onChange={(e) => setExam(e.target.checked)}
            data-testid="exam-mode"
          />
          <span>
            Exam mode
            <span className="block text-xs text-gray-500">No feedback until the end; you can change answers before you finish.</span>
          </span>
        </label>
        <button
          type="button"
          disabled={count === 0}
          onClick={() => start()}
          data-testid="start-quiz"
          className="mt-4 rounded-lg bg-brand-500 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
        >
          Start ({count} questions)
        </button>
        <QuizNotes
          notes={notes}
          defaultOpen={false}
          intro="Where the slides disagree, had a typo, were unreadable, or a topic has no question. Worth a look before you start: these can change which answer is right."
        />
      </div>
    );
  }

  if (phase === 'done') {
    const s = scoreQuiz(items, answers);
    return (
      <div className="mx-auto max-w-2xl">
        <ScoreSummary
          {...s}
          onRetryMissed={() => start(new Set(s.missed.map((m) => m.key)))}
          onRestart={() => setPhase('setup')}
        />
        <QuizNotes
          notes={notes}
          intro="Check missed questions against these: slide discrepancies, corrections, and topics the quiz doesn't cover."
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl">
      <QuestionCard
        item={current}
        picked={picked}
        onPick={pick}
        mode={mode}
        position={pos + 1}
        total={items.length}
        answeredCount={answers.length}
        canBack={pos > 0}
        onBack={back}
        onNext={next}
        isLast={pos + 1 >= items.length}
        onJump={jump}
        maxJump={frontier + 1}
        reviewing={pos < frontier}
        onResume={() => setPos(frontier)}
      />
    </div>
  );
}
