import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GENERATION_CONFIG } from '@/lib/config';
import type { Guide } from '@/lib/guide-schema';
import { contentTokens, jaccard, lectureObjectiveIds } from '@/lib/ids';
import { isNearDuplicate } from '@/lib/learning/dedupe';
import { addToBank, emptyHistory, enforceLimits, LIMITS, parseHistory, recordSession, type BankQuestion } from '@/lib/learning/history';
import { objectiveStats } from '@/lib/learning/mastery';
import { sourceObjectives, withStableIds } from '@/lib/objectives';
import { parseOpenedFile, toQuizFile } from '@/lib/quizFile';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 10);

const guideWith = (objectives: string[]): Guide => ({
  title: 't', shortTitle: 't', subtitle: '', sourceCredit: '', courseLabel: null, cover: null, notes: [], generatedAt: '',
  config: DEFAULT_GENERATION_CONFIG, model: 'mock',
  lectures: [{
    title: 'CKD', shortTitle: 'CKD', lecturer: null, sourceName: null, objectivesKind: 'objectives',
    objectives: objectives.map((objective) => ({ objective, answer: 'a' })), keyTables: [], casesTitle: null, cases: [], pearls: [],
    knowForExam: [], supplementBox: null, rapidReview: [], notes: [],
    mcqs: [{ stem: 's', options: ['1', '2', '3', '4'], answer: 'A', rationale: 'r', objectiveRef: 0 }],
  }],
});

describe('review fixes: history integrity', () => {
  it('clamps or drops AI-written bank questions so the store always reloads', () => {
    const ok: BankQuestion = { id: 'q_good1', o: 'o_abc12', lecture: 'L'.repeat(900), stem: 's'.repeat(5000), options: ['a', 'b', 'c', 'x'.repeat(3000)], answer: 'A', rationale: 'r'.repeat(9000), createdAt: T0 };
    const bad = { ...ok, id: 'not-an-id' } as BankQuestion;
    const h = addToBank(emptyHistory(), [ok, bad, ok], T0);
    expect(h.bank).toHaveLength(1);
    expect(h.bank[0].lecture).toHaveLength(300);
    expect(() => parseHistory(JSON.parse(JSON.stringify(h)))).not.toThrow();
  });

  it('enforces the objective cap with everything recorded about dropped objectives', () => {
    const h = emptyHistory();
    for (let i = 0; i < LIMITS.objectives + 5; i++) {
      const o = `o_x${i.toString(36)}`;
      h.objectives[o] = { text: `${i}`, lecture: 'L', reviewedAt: null };
      h.attempts.push({ q: `q_x${i.toString(36)}`, o, s: 's_aaaa', at: T0 + i, ok: true, fresh: true });
    }
    h.sessions.push({ id: 's_aaaa', at: T0, mode: 'comprehensive', title: '', total: 1, correct: 1, fresh: 1, freshCorrect: 1 });
    const capped = enforceLimits(h);
    expect(Object.keys(capped.objectives)).toHaveLength(LIMITS.objectives);
    expect(capped.objectives['o_x0']).toBeUndefined(); // least recently used went first
    expect(capped.attempts.some((a) => a.o === 'o_x0')).toBe(false);
    expect(() => parseHistory(JSON.parse(JSON.stringify(capped)))).not.toThrow();
  });

  it('keeps repeats as repeats when older attempts or question records are gone', () => {
    const base = emptyHistory();
    base.sessions.push({ id: 's_bbbb', at: T0 + DAY, mode: 'retry', title: '', total: 1, correct: 1, fresh: 0, freshCorrect: 0 });
    base.attempts.push({ q: 'q_aa1', o: null, s: 's_bbbb', at: T0 + DAY, ok: true, fresh: false }); // the fresh one was trimmed
    expect(parseHistory(JSON.parse(JSON.stringify(base))).attempts[0].fresh).toBe(false);
    // Question metadata evicted but the attempt log remembers it: answering again is a repeat.
    const again = recordSession(base, { id: 's_cccc', at: T0 + 2 * DAY, mode: 'comprehensive', title: '', items: [{ qid: 'q_aa1', objectiveId: null, objectiveText: null, lecture: 'L', stem: 's', correctText: 'c', ok: true }] });
    expect(again.attempts.at(-1)!.fresh).toBe(false);
  });

  it('does not let re-answering memorized questions postpone a retention check', () => {
    const shown = [0, 1, 2].map((i) => ({ q: `q_r${i}`, o: 'o_rr1', s: 's_day0', at: T0, ok: true, fresh: true }));
    const repeats = [0, 1].map((i) => ({ q: `q_r${i}`, o: 'o_rr1', s: 's_day6', at: T0 + 6 * DAY, ok: true, fresh: false }));
    expect(objectiveStats('o_rr1', [...shown, ...repeats], { now: T0 + 8 * DAY }).status).toBe('retention');
  });
});

describe('review fixes: ids and duplicates', () => {
  it('gives repeated objective text distinct ids (first unchanged), consistently everywhere', () => {
    const ids = lectureObjectiveIds('CKD', ['Stage CKD', 'Treat', 'Stage CKD']);
    expect(new Set(ids).size).toBe(3);
    expect(ids[0]).toBe(lectureObjectiveIds('CKD', ['Stage CKD'])[0]);
    const g = guideWith(['Stage CKD', 'Treat', 'Stage CKD']);
    expect(sourceObjectives(g).map((o) => o.id)).toEqual(ids);
    expect(withStableIds(g).lectures[0].objectives.map((o) => o.id)).toEqual(ids);
  });

  it('does not treat two different stopword-only stems as paraphrases', () => {
    expect(jaccard(contentTokens('Which of the following?'), contentTokens('What is this?'))).toBe(0);
    expect(isNearDuplicate({ stem: 'Which of the following?' }, { stem: 'What is this?' })).toBeNull();
  });

  it('exports quizzes that always re-open, even with very long objectives', () => {
    const opened = parseOpenedFile(JSON.stringify(toQuizFile(guideWith(['x'.repeat(5000)]))));
    expect(opened.kind).toBe('quiz');
  });
});

describe('review fixes: unreadable stored progress is never overwritten', () => {
  const data = new Map<string, string>();
  beforeEach(() => {
    data.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    });
    vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {} });
    vi.resetModules();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('blocks saves, keeps a backup, and exports the raw data', async () => {
    const raw = JSON.stringify({ kind: 'studysweet-progress', version: 9, important: true });
    data.set('studysweet:progress', raw);
    const store = await import('@/lib/learning/store');
    expect(store.historyLoadError()).toMatch(/newer version/);
    expect(() => store.updateHistory((h) => ({ ...h, updatedAt: 1 }))).toThrow(store.HistoryStorageError);
    expect(data.get('studysweet:progress')).toBe(raw);
    expect(data.get('studysweet:progress:unreadable')).toBe(raw);
    expect(store.exportHistoryJson()).toBe(raw);
    store.deleteHistory();
    expect(store.historyLoadError()).toBeNull();
    store.updateHistory((h) => ({ ...h, updatedAt: 5 }));
    expect(JSON.parse(data.get('studysweet:progress')!).updatedAt).toBe(5);
  });
});
