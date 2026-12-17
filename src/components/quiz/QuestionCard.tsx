'use client';

import { useState } from 'react';
import { RichText } from '@/components/guide/RichText';
import { LETTERS, type Letter } from '@/lib/guide-schema';
import { itemLabel, type QuizItem } from '@/lib/quiz';
import { stripEmphasis } from '@/lib/richtext';

type Props = {
  item: QuizItem;
  picked: Letter | null;
  onPick: (l: Letter) => void;
  /** 'feedback' = answer is locked in and explained immediately; 'exam' = no feedback, answer can change. */
  mode: 'feedback' | 'exam';
  position: number; // 1-based
  total: number;
  answeredCount: number;
  canBack: boolean;
  onBack: () => void;
  onNext: () => void;
  isLast: boolean;
  /** Jump to an already-answered question (1-based); only questions up to the current one are reachable. */
  onJump: (n: number) => void;
  maxJump: number;
  /** Viewing an earlier question while a later one is still open. */
  reviewing: boolean;
  onResume: () => void;
};

export function QuestionCard(props: Props) {
  const { item, picked, onPick, mode, position, total, answeredCount, isLast } = props;
  const [jump, setJump] = useState('');
  const [jumpError, setJumpError] = useState<string | null>(null);
  const answered = picked !== null;
  const showFeedback = mode === 'feedback' && answered;
  const correct = picked === item.mcq.answer;
  const locked = mode === 'feedback' && answered; // no changing answers once feedback is shown

  return (
    <div className="rounded-xl border border-gray-200 bg-surface p-4 sm:p-6" data-testid="question-card">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500">
        <span data-testid="question-position">
          Question {position} of {total}
          {mode === 'exam' ? <span className="ml-2 rounded bg-gray-100 px-1.5 py-0.5 font-medium text-gray-700">Exam mode</span> : null}
        </span>
        <span title={item.origin === 'adaptive' ? 'Written by AI from your study guide and checked against it' : undefined}>{itemLabel(item)}</span>
      </div>
      <div className="mb-3 h-1.5 overflow-hidden rounded bg-gray-100" title={`${answeredCount} of ${total} answered`}>
        <div className="h-full bg-brand-500 transition-all" style={{ width: `${(answeredCount / total) * 100}%` }} />
      </div>

      {props.reviewing ? (
        <div className="mb-3 flex items-center justify-between gap-2 rounded-lg bg-gray-50 px-3 py-1.5 text-xs text-gray-600">
          <span>{mode === 'exam' ? 'Reviewing an earlier answer (you can still change it).' : 'Reviewing an earlier answer.'}</span>
          <button type="button" onClick={props.onResume} className="font-medium text-brand-700 underline" data-testid="resume">
            Back to question {props.maxJump}
          </button>
        </div>
      ) : null}

      <p className="text-base font-medium text-gray-900">
        <RichText text={stripEmphasis(item.mcq.stem)} />
      </p>
      <ol className="mt-4 space-y-2">
        {item.mcq.options.map((o, i) => {
          const letter = LETTERS[i];
          const isAnswer = letter === item.mcq.answer;
          const isPicked = letter === picked;
          let cls = 'border-gray-200 hover:border-brand-300 hover:bg-brand-50';
          if (showFeedback) {
            if (isAnswer) cls = 'border-green-500 bg-green-50';
            else if (isPicked) cls = 'border-red-500 bg-red-50';
            else cls = 'border-gray-200 opacity-70';
          } else if (isPicked) {
            cls = 'border-brand-500 bg-brand-50';
          }
          return (
            <li key={letter}>
              <button
                type="button"
                disabled={locked}
                aria-pressed={isPicked}
                onClick={() => onPick(letter)}
                data-testid={`option-${letter}`}
                className={`flex w-full items-start gap-3 rounded-lg border-2 px-3 py-2 text-left text-sm transition ${cls}`}
              >
                <span className="mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-gray-100 text-xs font-bold text-gray-700">
                  {letter}
                </span>
                <span>
                  <RichText text={stripEmphasis(o)} />
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      {showFeedback ? (
        <div className={`mt-4 rounded-lg px-3 py-2 text-sm ${correct ? 'bg-green-50 text-green-900' : 'bg-red-50 text-red-900'}`} data-testid="feedback">
          <p className="font-semibold">{correct ? 'Correct.' : `Not quite: the answer is ${item.mcq.answer}.`}</p>
          <p className="mt-0.5">
            <RichText text={item.mcq.rationale} />
          </p>
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={props.onBack}
          disabled={!props.canBack}
          data-testid="back"
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-40"
        >
          ← Back
        </button>
        <button
          type="button"
          onClick={props.onNext}
          disabled={!answered}
          data-testid="next"
          title={answered ? undefined : 'Answer this question to continue'}
          className="rounded-lg bg-brand-500 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-40"
        >
          {isLast ? (mode === 'exam' ? 'Finish exam' : 'See results') : 'Next'} →
        </button>
        {props.maxJump > 1 ? (
          <form
            noValidate
            className="ml-auto flex items-center gap-1.5 text-xs text-gray-600"
            onSubmit={(e) => {
              e.preventDefault();
              const n = Math.round(Number(jump));
              if (n >= 1 && n <= props.maxJump) {
                props.onJump(n);
                setJumpError(null);
              } else {
                setJumpError(`Only questions 1–${props.maxJump} are open so far.`);
              }
              setJump('');
              // Hand the keyboard back to the quiz (arrows, 1–4, Enter).
              (document.activeElement as HTMLElement | null)?.blur();
            }}
          >
            <label htmlFor="quiz-jump">Go to #</label>
            <input
              id="quiz-jump"
              type="number"
              min={1}
              max={props.maxJump}
              value={jump}
              onChange={(e) => setJump(e.target.value)}
              placeholder={`1–${props.maxJump}`}
              data-testid="jump-input"
              className="w-16 rounded border border-gray-300 bg-surface px-1.5 py-1 text-sm"
            />
            <button type="submit" className="rounded border border-gray-300 px-2 py-1 hover:bg-gray-50" data-testid="jump-go">
              Go
            </button>
          </form>
        ) : null}
      </div>
      {jumpError ? (
        <p className="mt-1 text-right text-xs text-red-700" role="status" data-testid="jump-error">
          {jumpError}
        </p>
      ) : null}
      <p className="mt-2 text-xs text-gray-400">
        Keys: 1–4 or A–D to answer{mode === 'exam' ? ' (you can change it)' : ''}, Enter or → for next, ← for back.
      </p>
    </div>
  );
}
