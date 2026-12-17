'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Letter, Note } from '@/lib/guide-schema';
import { addToBank, newSessionId, recordSession, type AssessmentMode, type BankQuestion } from '@/lib/learning/history';
import { profileFor } from '@/lib/learning/mastery';
import { planRetention, planTargeted, selectComprehensive, selectRetryMissed, type Plan } from '@/lib/learning/select';
import { HistoryStorageError, updateHistory } from '@/lib/learning/store';
import { correctText, sourceObjectives, type TrackedObjective } from '@/lib/objectives';
import { avoidList, buildPracticeRequest, requestPractice } from '@/lib/practice';
import { bankItem, bankItems, keyToLetter, orderItems, scoreQuiz, sourceItems, type QuizAnswer, type QuizItem } from '@/lib/quiz';
import { quizNotes, type QuizSource } from '@/lib/quizFile';
import { richToPlain } from '@/lib/richtext';
import { useHistory } from '@/components/learning/useHistory';
import { QuizNotes } from './QuizNotes';
import { QuestionCard } from './QuestionCard';
import { ScoreSummary } from './ScoreSummary';

/** Wall-clock time for event handlers (kept out of render). */
const clock = () => Date.now();

type Phase = 'setup' | 'preparing' | 'running' | 'done';
type Session = { id: string; mode: AssessmentMode; fresh: Set<string> };

const MODES: Array<{ value: AssessmentMode; title: string; desc: string }> = [
  { value: 'comprehensive', title: 'Comprehensive', desc: 'Covers every objective. Prefers questions you haven’t answered before.' },
  { value: 'targeted', title: 'Targeted', desc: 'Fresh questions on your weakest objectives, plus a few strong ones to check nothing slipped.' },
  { value: 'retry', title: 'Retry missed', desc: 'The questions you got wrong last time. Good practice, but counts less as evidence.' },
  { value: 'retention', title: 'Retention', desc: 'Fresh questions on objectives you’ve already shown you know.' },
];

export type PracticeSource = QuizSource & { config?: { subject: string; examStyle: string } };

/** Client-only quiz over the guide's MCQs (server-assigned letters), with adaptive assessment modes. */
export function QuizRunner({
  guide,
  initialMode = 'comprehensive',
  onReview,
  onPhaseChange,
}: {
  guide: PracticeSource;
  initialMode?: AssessmentMode;
  /** Open an objective's study material (guide viewer); absent for quiz files. */
  onReview?: (o: TrackedObjective) => void;
  /** Lets the parent keep a finished quiz's results mounted while the learner reviews the guide. */
  onPhaseChange?: (phase: 'setup' | 'preparing' | 'running' | 'done') => void;
}) {
  const history = useHistory();
  const withMcqs = guide.lectures.map((l, i) => ({ i, l })).filter(({ l }) => l.mcqs.length > 0);
  const notes = quizNotes(guide);
  const [phase, setPhase] = useState<Phase>('setup');
  const [mode, setMode] = useState<AssessmentMode>(initialMode);
  const [scope, setScope] = useState<number[]>(withMcqs.map(({ i }) => i));
  const [shuffle, setShuffle] = useState(true);
  const [exam, setExam] = useState(false);
  const [countInput, setCountInput] = useState('');
  const [items, setItems] = useState<QuizItem[]>([]);
  const [pos, setPos] = useState(0);
  const [answers, setAnswers] = useState<QuizAnswer[]>([]);
  const [session, setSession] = useState<Session | null>(null);
  const [practiceNotes, setPracticeNotes] = useState<Note[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [fallback, setFallback] = useState<{ items: QuizItem[]; mode: AssessmentMode } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [preparing, setPreparing] = useState<{ count: number; objectives: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const abortRef = useRef<AbortController | null>(null);

  // Derived deterministically from the source + history (recomputed only when either changes, not per keypress).
  // Aliases are resolved over the whole source, then narrowed to the chosen lectures.
  const { rows, srcItems, pool, missedBefore, strongCount, assessed, plans } = useMemo(() => {
    const all = profileFor(history, sourceObjectives(guide), now);
    const rows = all.filter((r) => scope.includes(r.lectureIndex));
    const srcItems = sourceItems(guide, scope, new Map(all.map((r) => [r.id, r.historyId])));
    const pool = [...srcItems, ...bankItems(history.bank, rows)];
    const plans: Partial<Record<AssessmentMode, Plan>> = {
      targeted: planTargeted(pool, rows, history),
      retention: planRetention(pool, rows, history),
    };
    return {
      rows,
      srcItems,
      pool,
      missedBefore: selectRetryMissed(pool, history),
      strongCount: rows.filter((r) => r.stats.status === 'demonstrated' || r.stats.status === 'retention').length,
      assessed: rows.some((r) => r.stats.status !== 'unassessed'),
      plans,
    };
  }, [history, guide, scope, now]);
  const count = Math.max(1, Math.min(pool.length, Math.round(Number(countInput)) || srcItems.length));
  const plan = plans[mode] ?? null;

  const unavailable: Partial<Record<AssessmentMode, string>> = {
    targeted: !assessed
      ? 'Take a comprehensive assessment first.'
      : plans.targeted?.allocations.length === 0
        ? 'No weak objectives right now. Try a retention check.'
        : undefined,
    retry: missedBefore.length === 0 ? 'Nothing missed yet.' : undefined,
    retention: strongCount === 0 ? 'No objectives with demonstrated understanding yet.' : undefined,
  };

  const begin = (list: QuizItem[], m: AssessmentMode) => {
    const ordered = orderItems(list, shuffle);
    setItems(ordered);
    setAnswers([]);
    setPos(0);
    setSession({ id: newSessionId(), mode: m, fresh: new Set(ordered.filter((it) => !history.questions[it.qid]).map((it) => it.qid)) });
    setSaveError(null);
    setFallback(null);
    setPhase(ordered.length ? 'running' : 'setup');
  };

  const start = async (m: AssessmentMode) => {
    setError(null);
    setFallback(null);
    setPracticeNotes([]);
    if (m === 'comprehensive') return begin(selectComprehensive(pool, history, count), m);
    if (m === 'retry') return begin(missedBefore, m);
    const p = plans[m];
    if (!p || p.allocations.length === 0) return;
    if (p.generate.length === 0) return begin(p.items, m);

    const ac = new AbortController();
    abortRef.current = ac;
    const needed = p.generate.reduce((n, g) => n + g.count, 0);
    setPreparing({ count: needed, objectives: p.generate.length });
    setPhase('preparing');
    try {
      const targetIds = new Set(p.generate.map((g) => g.row.historyId));
      const req = buildPracticeRequest({
        source: guide,
        mode: m,
        generate: p.generate,
        avoid: avoidList(pool, Object.values(history.questions), targetIds),
      });
      const res = await requestPractice(req, ac.signal);
      const byId = new Map(rows.map((r) => [r.historyId, r]));
      const at = clock();
      const bank: BankQuestion[] = res.questions.map((q) => ({
        id: q.id,
        o: q.objectiveId,
        lecture: byId.get(q.objectiveId)?.lectureTitle ?? '',
        stem: q.stem,
        options: q.options,
        answer: q.answer,
        rationale: q.rationale,
        createdAt: at,
      }));
      try {
        updateHistory((h) => addToBank(h, bank, at));
      } catch (e) {
        setSaveError(e instanceof HistoryStorageError ? e.message : 'New questions could not be saved for later.');
      }
      const fresh = bank.flatMap((b) => {
        const row = byId.get(b.o);
        return row ? [bankItem(b, row)] : [];
      });
      setPracticeNotes(res.notes);
      begin([...p.items, ...fresh], m);
    } catch (e) {
      setPhase('setup');
      if (ac.signal.aborted) return;
      setError((e as Error).message);
      if (p.items.length > 0) setFallback({ items: p.items, mode: m });
    } finally {
      setPreparing(null);
      abortRef.current = null;
    }
  };

  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => onPhaseChange?.(phase), [phase, onPhaseChange]);

  const finish = () => {
    if (!session) return;
    const at = Date.now();
    const byKey = new Map(answers.map((a) => [a.key, a]));
    const answered = items.flatMap((it) => {
      const a = byKey.get(it.key);
      if (!a) return [];
      return [
        {
          qid: it.qid,
          objectiveId: it.objectiveId,
          objectiveText: it.objective ? richToPlain(it.objective.text) : null,
          lecture: it.lectureTitle,
          stem: richToPlain(it.mcq.stem),
          correctText: richToPlain(correctText(it.mcq)),
          ok: a.correct,
        },
      ];
    });
    try {
      updateHistory((h) => recordSession(h, { id: session.id, at, mode: session.mode, title: guide.title, items: answered }));
    } catch (e) {
      setSaveError(e instanceof HistoryStorageError ? e.message : 'Your results could not be saved to your progress.');
    }
    setNow(at);
    setPhase('done');
  };

  const examMode = exam ? 'exam' : 'feedback';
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
    if (pos + 1 >= items.length) finish();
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

  if (phase === 'preparing') {
    return (
      <div className="mx-auto max-w-xl rounded-xl border border-gray-200 bg-surface p-6 text-sm" data-testid="quiz-preparing" aria-live="polite">
        <p className="font-semibold text-gray-900">
          Writing {preparing?.count} fresh question{preparing?.count === 1 ? '' : 's'} on {preparing?.objectives} objective
          {preparing?.objectives === 1 ? '' : 's'}…
        </p>
        <p className="mt-1 text-gray-600">Each one is checked against your guide and against questions you&apos;ve already seen. This takes about a minute.</p>
        <button
          type="button"
          onClick={() => abortRef.current?.abort()}
          className="mt-4 rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"
        >
          Cancel
        </button>
      </div>
    );
  }

  if (phase === 'setup') {
    const startCount =
      mode === 'comprehensive' ? (srcItems.length === 0 ? 0 : count) : mode === 'retry' ? missedBefore.length : (plan?.allocations.reduce((n, a) => n + a.count, 0) ?? 0);
    const toWrite = plan ? plan.generate.reduce((n, g) => n + g.count, 0) : 0;
    const blocked = unavailable[mode];
    return (
      <div className="mx-auto max-w-xl rounded-xl border border-gray-200 bg-surface p-4 sm:p-6" data-testid="quiz-setup">
        <h2 className="text-lg font-bold text-gray-900">Quiz yourself</h2>
        <fieldset className="mt-3">
          <legend className="text-xs font-semibold text-gray-700">Assessment</legend>
          <div role="radiogroup" className="mt-1 grid gap-1.5 sm:grid-cols-2">
            {MODES.map((m) => {
              const selected = mode === m.value;
              const off = !!unavailable[m.value];
              return (
                <button
                  key={m.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={off}
                  onClick={() => setMode(m.value)}
                  data-testid={`mode-${m.value}`}
                  title={off ? unavailable[m.value] : undefined}
                  className={`rounded-lg border-2 px-3 py-2 text-left transition disabled:opacity-50 ${
                    selected ? 'border-brand-500 bg-brand-50' : 'border-gray-200 hover:border-brand-200'
                  }`}
                >
                  <span className="block text-sm font-semibold text-gray-900">
                    {m.title}
                    {m.value === 'retry' && missedBefore.length ? <span className="font-normal text-gray-500"> ({missedBefore.length})</span> : null}
                  </span>
                  <span className="block text-xs text-gray-500">{m.desc}</span>
                </button>
              );
            })}
          </div>
        </fieldset>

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

        {mode === 'comprehensive' && pool.length > 1 ? (
          <label className="mt-3 flex items-center gap-2 text-sm">
            Questions
            <input
              type="number"
              min={1}
              max={pool.length}
              value={countInput}
              placeholder={String(srcItems.length)}
              onChange={(e) => setCountInput(e.target.value)}
              data-testid="question-count"
              className="w-20 rounded border border-gray-300 bg-surface px-1.5 py-1 text-sm"
            />
            <span className="text-xs text-gray-500">of {pool.length} available</span>
          </label>
        ) : null}
        {(mode === 'targeted' || mode === 'retention') && plan && plan.allocations.length > 0 ? (
          <div className="mt-3 rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-700" data-testid="plan-summary">
            <p>
              {startCount} questions on {plan.allocations.length} objective{plan.allocations.length === 1 ? '' : 's'}
              {toWrite === 0
                ? ', all ones you haven’t seen yet.'
                : plan.items.length === 0
                  ? `, all newly written for you (about a minute).`
                  : `: ${plan.items.length} you haven't seen yet, plus ${toWrite} newly written for you (about a minute).`}
            </p>
            <ul className="mt-1 list-disc pl-4 text-gray-600">
              {plan.allocations.slice(0, 6).map((a) => (
                <li key={a.row.id}>{richToPlain(a.row.text)}</li>
              ))}
              {plan.allocations.length > 6 ? <li>and {plan.allocations.length - 6} more</li> : null}
            </ul>
            {toWrite > 0 ? (
              <p className="mt-1 text-gray-500">To write new questions, the guide text for these objectives and the questions you&apos;ve seen are sent to the AI. Nothing is stored on the server.</p>
            ) : null}
          </div>
        ) : null}
        {blocked ? <p className="mt-3 text-xs text-gray-600">{blocked}</p> : null}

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
          disabled={startCount === 0 || !!blocked}
          onClick={() => void start(mode)}
          data-testid="start-quiz"
          className="mt-4 rounded-lg bg-brand-500 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
        >
          Start ({startCount} questions)
        </button>
        {error ? (
          <div className="mt-3 text-sm text-red-700" role="alert" data-testid="practice-error">
            <p>{error}</p>
            {fallback ? (
              <button type="button" onClick={() => begin(fallback.items, fallback.mode)} className="mt-1 font-medium underline">
                Start with the {fallback.items.length} unseen question{fallback.items.length === 1 ? '' : 's'} available
              </button>
            ) : null}
          </div>
        ) : null}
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
    const doneRows = rows;
    return (
      <div className="mx-auto max-w-2xl">
        <ScoreSummary
          {...s}
          items={items}
          answers={answers}
          mode={session?.mode ?? 'comprehensive'}
          fresh={session?.fresh ?? new Set()}
          rows={doneRows}
          saveError={saveError}
          onReview={onReview}
          onRetryMissed={() => begin(s.missed, 'retry')}
          onTargeted={
            doneRows.some((r) => ['reinforce', 'insufficient', 'unassessed'].includes(r.stats.status))
              ? () => {
                  setMode('targeted');
                  void start('targeted');
                }
              : undefined
          }
          onRestart={() => setPhase('setup')}
        />
        <QuizNotes
          notes={[...practiceNotes.map((n) => ({ ...n, lecture: 'New questions' })), ...notes]}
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
        mode={examMode}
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
