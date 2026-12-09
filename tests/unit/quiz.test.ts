import { describe, expect, it } from 'vitest';
import { buildQuiz, keyToLetter, scoreQuiz } from '@/lib/quiz';
import type { Guide } from '@/lib/guide-schema';
import { DEFAULT_GENERATION_CONFIG } from '@/lib/config';

const mcq = (answer: 'A' | 'B' | 'C' | 'D') => ({ stem: 's', options: ['1', '2', '3', '4'], answer, rationale: 'r', objectiveRef: null });
const lecture = (shortTitle: string, n: number) => ({
  title: shortTitle, shortTitle, lecturer: null, sourceName: null, objectivesKind: 'objectives' as const,
  objectives: [{ objective: 'o', answer: 'a' }], keyTables: [], casesTitle: null, cases: [], pearls: [], knowForExam: [],
  supplementBox: null, rapidReview: [], notes: [], mcqs: Array.from({ length: n }, () => mcq('B')),
});
const guide: Guide = {
  title: 't', shortTitle: 't', subtitle: '', sourceCredit: '', courseLabel: null, cover: null,
  lectures: [lecture('CKD', 3), lecture('HTN', 2)], notes: [], generatedAt: '', config: DEFAULT_GENERATION_CONFIG, model: 'mock',
};

describe('quiz', () => {
  it('maps keys to letters', () => {
    expect(keyToLetter('1')).toBe('A');
    expect(keyToLetter('d')).toBe('D');
    expect(keyToLetter('5')).toBeNull();
    expect(keyToLetter('Enter')).toBeNull();
  });
  it('builds by scope and retries missed only', () => {
    expect(buildQuiz(guide, { lectures: [1], shuffle: false })).toHaveLength(2);
    const all = buildQuiz(guide, { lectures: [0, 1], shuffle: true, seed: 1 });
    expect(all).toHaveLength(5);
    const s = scoreQuiz(all, [{ key: all[0].key, picked: 'B', correct: true }, { key: all[1].key, picked: 'A', correct: false }]);
    expect(s.correct).toBe(1);
    expect(s.missed).toHaveLength(4);
    expect(buildQuiz(guide, { lectures: [0, 1], shuffle: false, only: new Set(s.missed.map((m) => m.key)) })).toHaveLength(4);
  });
});
