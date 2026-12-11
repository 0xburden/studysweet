import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { GenerationConfigSchema } from '@/lib/config';
import { LectureSectionSchema, MockGuideFixtureSchema, type LectureDraft } from '@/lib/guide-schema';
import { isBalanced } from '@/lib/shuffle';
import { cleanText, fixTable, postprocessLecture, removeEmDashes, validateMcq } from '@/server/pipeline/postprocess';
import { applyPatches } from '@/server/pipeline/patch';

const fixture = MockGuideFixtureSchema.parse(
  JSON.parse(fs.readFileSync(path.resolve(__dirname, '../mock-guides/renal.json'), 'utf8')),
);
const cfg = GenerationConfigSchema.parse({});

function draft(over: Partial<LectureDraft> = {}): LectureDraft {
  return { ...structuredClone(fixture.lectures[0]), ...over };
}

describe('em dashes', () => {
  it('replaces clause dashes with semicolons and bare dashes with commas', () => {
    expect(removeEmDashes('Stage it — then substage')).toBe('Stage it; then substage');
    expect(removeEmDashes('dogs—cats')).toBe('dogs, cats');
    expect(cleanText('a — b', false)).toBe('a — b');
  });
});

describe('validateMcq', () => {
  const base = { stem: 'Q?', correct: 'A', distractors: ['B', 'C', 'D'], rationale: 'r', objectiveRef: null };
  it('accepts a clean MCQ', () => expect(validateMcq(base).mcq).not.toBeNull());
  it('drops correct-in-distractors (case-insensitive)', () =>
    expect(validateMcq({ ...base, distractors: ['b', 'a ', 'c'] }).mcq).toBeNull());
  it('drops duplicate distractors leaving < 3', () =>
    expect(validateMcq({ ...base, distractors: ['B', 'b', 'C'] }).mcq).toBeNull());
  it('drops all/none of the above', () =>
    expect(validateMcq({ ...base, distractors: ['B', 'C', 'None of the above'] }).mcq).toBeNull());
  it('trims extra distractors to 3', () =>
    expect(validateMcq({ ...base, distractors: ['B', 'C', 'D', 'E'] }).mcq?.distractors).toEqual(['B', 'C', 'D']));
});

describe('fixTable', () => {
  it('pads and truncates rows to the column count', () => {
    const log: string[] = [];
    const t = fixTable({ title: 't', columns: ['a', 'b', 'c'], rows: [['1'], ['1', '2', '3', '4']], caption: null }, log, 'x');
    expect(t?.rows).toEqual([['1', '', ''], ['1', '2', '3']]);
    expect(log).toHaveLength(2);
  });
  it('drops degenerate tables', () => {
    expect(fixTable({ title: 't', columns: ['a'], rows: [['1']], caption: null }, [], 'x')).toBeNull();
  });
});

describe('postprocessLecture', () => {
  it('produces a valid, balanced section from the fixture', () => {
    const lec = postprocessLecture(draft(), { cfg, seedKey: 'job:0', sourceName: 'CKD.pdf' });
    expect(LectureSectionSchema.parse(lec)).toBeTruthy();
    expect(lec.mcqs).toHaveLength(15);
    expect(isBalanced(lec.mcqs.map((m) => m.answer))).toBe(true);
    const text = JSON.stringify(lec);
    expect(text).not.toContain('—');
  });
  it('strips bold/italics from stems and options (not rationales)', () => {
    const d = draft();
    d.mcqs[0] = { ...d.mcqs[0], stem: 'Which is **most** likely?', correct: '**IRIS stage II**', distractors: ['*Stage I*', 'Stage III', 'NaHCO_{3}'], rationale: '**Because** of SDMA.' };
    const lec = postprocessLecture(d, { cfg, seedKey: 'k', sourceName: null });
    const q = lec.mcqs.find((m) => m.stem.startsWith('Which is'))!;
    expect(q.stem).toBe('Which is most likely?');
    expect([...q.options].sort()).toEqual(['IRIS stage II', 'NaHCO_{3}', 'Stage I', 'Stage III']);
    expect(q.rationale).toBe('**Because** of SDMA.');
  });
  it('removes em dashes and HTML from model output', () => {
    const lec = postprocessLecture(draft({ knowForExam: ['A — B', '<b>bold</b>'] }), { cfg, seedKey: 'k', sourceName: null });
    expect(lec.knowForExam).toEqual(['A; B', '**bold**']);
  });
  it('trims to the configured MCQ count and notes dropped questions', () => {
    const d = draft();
    d.mcqs[0] = { ...d.mcqs[0], distractors: [d.mcqs[0].correct, 'x', 'y'] };
    const lec = postprocessLecture(d, { cfg, seedKey: 'k', sourceName: null });
    expect(lec.mcqs).toHaveLength(14);
    expect(lec.notes.some((n) => n.type === 'coverage' && /removed/.test(n.text))).toBe(true);
    const lec2 = postprocessLecture(draft(), { cfg: { ...cfg, mcqsPerLecture: 5 }, seedKey: 'k', sourceName: null });
    expect(lec2.mcqs).toHaveLength(5);
  });
  it('respects section toggles', () => {
    const off = GenerationConfigSchema.parse({ sections: { pearls: false, cases: false, rapidReview: false } });
    const lec = postprocessLecture(draft(), { cfg: off, seedKey: 'k', sourceName: null });
    expect(lec.pearls).toEqual([]);
    expect(lec.cases).toEqual([]);
    expect(lec.rapidReview).toEqual([]);
    expect(lec.knowForExam.length).toBeGreaterThan(0);
  });
  it('nulls out-of-range objectiveRefs', () => {
    const d = draft();
    d.mcqs = d.mcqs.map((m) => ({ ...m, objectiveRef: 99 }));
    const lec = postprocessLecture(d, { cfg, seedKey: 'k', sourceName: null });
    expect(lec.mcqs.every((m) => m.objectiveRef === null)).toBe(true);
  });
});

describe('applyPatches', () => {
  it('replaces string fields by JSON pointer and appends objectives', () => {
    const d = draft();
    const { draft: out, applied, skipped } = applyPatches(d, [
      { path: '/objectives/0/answer', problem: 'p', fix: 'fixed' },
      { path: '/mcqs/2/distractors/1', problem: 'p', fix: 'new distractor' },
      { path: '/objectives/-', problem: 'missing', fix: 'New objective || Its answer' },
      { path: '/mcqs/999/stem', problem: 'p', fix: 'x' },
      { path: '/objectives', problem: 'p', fix: 'x' },
    ]);
    expect(applied).toBe(3);
    expect(skipped).toHaveLength(2);
    expect(out.objectives[0].answer).toBe('fixed');
    expect(out.mcqs[2].distractors[1]).toBe('new distractor');
    expect(out.objectives.at(-1)).toEqual({ objective: 'New objective', answer: 'Its answer' });
    expect(d.objectives[0].answer).not.toBe('fixed'); // original untouched
  });
});

describe('review fixes', () => {
  it('keeps cells aligned when an empty header column is dropped', () => {
    const t = fixTable(
      { title: 't', columns: ['A', 'B', '', 'D'], rows: [['a', 'b', 'junk', 'd']], caption: null },
      [],
      'x',
    );
    expect(t?.columns).toEqual(['A', 'B', 'D']);
    expect(t?.rows).toEqual([['a', 'b', 'd']]);
  });
  it('remaps objectiveRefs when empty objectives are dropped', () => {
    const d = draft({
      objectives: [
        { objective: 'one', answer: 'a' },
        { objective: '', answer: '' },
        { objective: 'three', answer: 'c' },
      ],
    });
    d.mcqs = d.mcqs.map((m, i) => ({ ...m, objectiveRef: i === 0 ? 2 : i === 1 ? 1 : 0 }));
    const lec = postprocessLecture(d, { cfg: { ...cfg, mcqsPerLecture: 15 }, seedKey: 'k', sourceName: null });
    expect(lec.objectives.map((o) => o.objective)).toEqual(['one', 'three']);
    const byStem = new Map(lec.mcqs.map((m) => [m.stem, m.objectiveRef]));
    expect(byStem.get(d.mcqs[0].stem)).toBe(1); // old 2 → new 1
    expect(byStem.get(d.mcqs[1].stem)).toBeNull(); // pointed at the dropped one
  });
  it('a single invalid patch does not discard the valid ones', () => {
    const { draft: out, applied, skipped } = applyPatches(draft(), [
      { path: '/objectivesKind', problem: 'p', fix: 'bogus' },
      { path: '/objectives/0/answer', problem: 'p', fix: 'kept' },
      { path: '/notes/0/type', problem: 'p', fix: 'nope' },
    ]);
    expect(applied).toBe(1);
    expect(skipped).toHaveLength(2);
    expect(out.objectives[0].answer).toBe('kept');
    expect(out.objectivesKind).toBe('objectives');
  });
});

describe('quiz-only coverage notes', () => {
  it('names the uncovered objectives (also for core topics)', () => {
    const quizCfg = GenerationConfigSchema.parse({ output: 'quiz', mcqsPerLecture: 15 });
    const d = draft({
      objectivesKind: 'coreTopics',
      objectives: [
        { objective: 'IRIS staging', answer: '' },
        { objective: '**Phosphate** binders', answer: '' },
      ],
    });
    d.mcqs = d.mcqs.map((m) => ({ ...m, objectiveRef: 0 }));
    const lec = postprocessLecture(d, { cfg: quizCfg, seedKey: 'k', sourceName: null });
    const note = lec.notes.find((n) => n.type === 'coverage');
    expect(note?.text).toBe('No practice question covers this topic: 2. Phosphate binders.');
  });
});
