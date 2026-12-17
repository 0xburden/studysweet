import { describe, expect, it } from 'vitest';
import { DEFAULT_GENERATION_CONFIG } from '@/lib/config';
import type { Guide } from '@/lib/guide-schema';
import { parseOpenedFile, quizFilename, quizFromGuides, toQuizFile } from '@/lib/quizFile';
import { buildQuiz } from '@/lib/quiz';

const mcq = { stem: 's', options: ['1', '2', '3', '4'], answer: 'B' as const, rationale: 'r', objectiveRef: 0 };
const lecture = (shortTitle: string, n: number) => ({
  title: `${shortTitle} lecture`, shortTitle, lecturer: null, sourceName: null, objectivesKind: 'objectives' as const,
  objectives: [{ objective: 'o', answer: 'a' }], keyTables: [], casesTitle: null, cases: [], pearls: [], knowForExam: [],
  supplementBox: null, rapidReview: [], notes: [], mcqs: Array.from({ length: n }, () => mcq),
});
const guide = (t: string, lectures: ReturnType<typeof lecture>[]): Guide => ({
  title: `${t}: Exam Study Guide`, shortTitle: t, subtitle: '', sourceCredit: '', courseLabel: null, cover: null,
  lectures, notes: [], generatedAt: '', config: DEFAULT_GENERATION_CONFIG, model: 'mock',
});

describe('quiz file', () => {
  it('exports only questions and round-trips through parseOpenedFile', () => {
    const q = toQuizFile(guide('CKD', [lecture('CKD', 3), lecture('Empty', 0)]));
    expect(q.lectures.map((l) => l.shortTitle)).toEqual(['CKD']);
    // Objective labels (with stable ids) travel for progress tracking; the guide's answers (study content) don't.
    expect(q.lectures[0].objectives).toEqual([{ id: expect.stringMatching(/^o_/), objective: 'o' }]);
    expect(JSON.stringify(q.lectures[0].objectives)).not.toContain('answer');
    expect(q.lectures[0].mcqs[0].id).toMatch(/^q_/);
    const opened = parseOpenedFile(JSON.stringify(q));
    expect(opened.kind).toBe('quiz');
    if (opened.kind === 'quiz') expect(buildQuiz(opened.quiz, { lectures: [0], shuffle: false })).toHaveLength(3);
  });
  it('carries notes (discrepancies, coverage gaps) into the export', () => {
    const g = guide('CKD', [lecture('CKD', 2)]);
    g.lectures[0].notes = [{ type: 'coverage', text: 'gap' }];
    g.notes = [{ type: 'discrepancy', text: 'cross-lecture' }];
    const q = toQuizFile(g);
    expect(q.lectures[0].notes).toEqual([{ type: 'coverage', text: 'gap' }]);
    expect(q.notes).toHaveLength(1);
    // older exports without notes still open
    const legacy = { ...q, notes: undefined, lectures: q.lectures.map(({ notes: _n, ...l }) => l) };
    const opened = parseOpenedFile(JSON.stringify(legacy));
    expect(opened.kind === 'quiz' && opened.quiz.lectures[0].notes).toEqual([]);
  });
  it('merges several guides into one quiz', () => {
    const q = quizFromGuides([guide('A', [lecture('A', 2)]), guide('B', [lecture('B', 1)])]);
    expect(q.lectures).toHaveLength(2);
    expect(q.title).toMatch(/2 study guides/);
  });
  it('recognizes saved guides and rejects other JSON', () => {
    expect(parseOpenedFile(JSON.stringify({ version: 1, guides: [guide('A', [lecture('A', 1)])] })).kind).toBe('guide');
    expect(parseOpenedFile(JSON.stringify(guide('A', [lecture('A', 1)]))).kind).toBe('guide');
    expect(() => parseOpenedFile('{"hello":1}')).toThrow(/not a study guide or quiz/);
    expect(() => parseOpenedFile('nope')).toThrow(/not valid JSON/);
  });
  it('makes safe filenames', () => expect(quizFilename('CKD: "IRIS"/x')).toBe('CKD IRIS x Quiz.quiz.json'));
});
