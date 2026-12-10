'use client';

import { RichText } from '@/components/guide/RichText';
import { LETTERS, type Letter } from '@/lib/guide-schema';
import type { QuizItem } from '@/lib/quiz';

export function QuestionCard({
  item,
  picked,
  onPick,
  onNext,
  position,
  total,
  isLast,
}: {
  item: QuizItem;
  picked: Letter | null;
  onPick: (l: Letter) => void;
  onNext: () => void;
  position: number;
  total: number;
  isLast: boolean;
}) {
  const answered = picked !== null;
  const correct = picked === item.mcq.answer;
  return (
    <div className="rounded-xl border border-gray-200 bg-surface p-4 sm:p-6" data-testid="question-card">
      <div className="mb-2 flex items-center justify-between text-xs text-gray-500">
        <span>
          Question {position} of {total}
        </span>
        <span>
          {item.lecture} #{item.number}
        </span>
      </div>
      <div className="mb-3 h-1.5 overflow-hidden rounded bg-gray-100">
        <div className="h-full bg-brand-500 transition-all" style={{ width: `${((position - 1) / total) * 100}%` }} />
      </div>
      <p className="text-base font-medium text-gray-900">
        <RichText text={item.mcq.stem} />
      </p>
      <ol className="mt-4 space-y-2">
        {item.mcq.options.map((o, i) => {
          const letter = LETTERS[i];
          const isAnswer = letter === item.mcq.answer;
          const isPicked = letter === picked;
          let cls = 'border-gray-200 hover:border-brand-300 hover:bg-brand-50';
          if (answered) {
            if (isAnswer) cls = 'border-green-500 bg-green-50';
            else if (isPicked) cls = 'border-red-500 bg-red-50';
            else cls = 'border-gray-200 opacity-70';
          }
          return (
            <li key={letter}>
              <button
                type="button"
                disabled={answered}
                onClick={() => onPick(letter)}
                data-testid={`option-${letter}`}
                className={`flex w-full items-start gap-3 rounded-lg border-2 px-3 py-2 text-left text-sm transition ${cls}`}
              >
                <span className="mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-gray-100 text-xs font-bold text-gray-700">
                  {letter}
                </span>
                <span>
                  <RichText text={o} />
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      {answered ? (
        <div className={`mt-4 rounded-lg px-3 py-2 text-sm ${correct ? 'bg-green-50 text-green-900' : 'bg-red-50 text-red-900'}`} data-testid="feedback">
          <p className="font-semibold">{correct ? 'Correct.' : `Not quite: the answer is ${item.mcq.answer}.`}</p>
          <p className="mt-0.5">
            <RichText text={item.mcq.rationale} />
          </p>
        </div>
      ) : (
        <p className="mt-3 text-xs text-gray-400">Keys: 1–4 or A–D to answer, Enter for next.</p>
      )}
      {answered ? (
        <button
          type="button"
          onClick={onNext}
          data-testid="next"
          className="mt-4 rounded-lg bg-brand-500 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-600"
        >
          {isLast ? 'See results' : 'Next'} ↵
        </button>
      ) : null}
    </div>
  );
}
