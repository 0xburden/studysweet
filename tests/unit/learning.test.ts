import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_GENERATION_CONFIG, GenerationConfigSchema } from '@/lib/config';
import { MockGuideFixtureSchema, type Guide } from '@/lib/guide-schema';
import { objectiveId, questionId } from '@/lib/ids';
import { filterDuplicates, isNearDuplicate } from '@/lib/learning/dedupe';
import {
  emptyHistory,
  enforceLimits,
  LIMITS,
  mergeHistory,
  parseHistory,
  recordSession,
  resetObjectives,
  type AnsweredItem,
  type AssessmentMode,
  type History,
} from '@/lib/learning/history';
import { objectiveStats, profileFor, resolveAliases, reviewPriorities, type ProfileRow } from '@/lib/learning/mastery';
import { MAX_GENERATE, planRetention, planTargeted, selectComprehensive, selectRetryMissed } from '@/lib/learning/select';
import { correctText, mcqId, sourceObjectives, withStableIds } from '@/lib/objectives';
import { avoidList, buildPracticeRequest, PracticeRequestSchema } from '@/lib/practice';
import { bankItems, sourceItems, type QuizItem } from '@/lib/quiz';
import { parseOpenedFile, toQuizFile } from '@/lib/quizFile';
import { postprocessLecture } from '@/server/pipeline/postprocess';

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 0, 10);

const fixture = MockGuideFixtureSchema.parse(JSON.parse(fs.readFileSync(path.resolve(__dirname, '../mock-guides/renal.json'), 'utf8')));
const cfg = GenerationConfigSchema.parse({ mcqsPerLecture: 15 });

/** A real post-processed guide (4 lectures × 15 MCQs, objectives with ids). */
function makeGuide(): Guide {
  return {
    title: fixture.title,
    shortTitle: fixture.shortTitle,
    subtitle: fixture.subtitle,
    sourceCredit: fixture.sourceCredit,
    courseLabel: null,
    cover: null,
    lectures: fixture.lectures.map((l, i) => postprocessLecture(structuredClone(l), { cfg, seedKey: `t:${i}`, sourceName: `${i}.pdf` })),
    notes: [],
    generatedAt: '',
    config: cfg,
    model: 'mock',
  };
}

/** Strip stored ids, as in files saved before this feature. */
function legacy(g: Guide): Guide {
  return {
    ...g,
    lectures: g.lectures.map((l) => ({
      ...l,
      objectives: l.objectives.map(({ id: _id, ...o }) => o),
      mcqs: l.mcqs.map(({ id: _id, ...m }) => m),
    })),
  };
}

const answered = (it: QuizItem, ok: boolean): AnsweredItem => ({
  qid: it.qid,
  objectiveId: it.objectiveId,
  objectiveText: it.objective?.text ?? null,
  lecture: it.lectureTitle,
  stem: it.mcq.stem,
  correctText: correctText(it.mcq),
  ok,
});

let sid = 0;
function take(h: History, items: QuizItem[], ok: (it: QuizItem, i: number) => boolean, at: number, mode: AssessmentMode = 'comprehensive'): History {
  return recordSession(h, { id: `s_test${(sid++).toString().padStart(4, '0')}`, at, mode, title: 't', items: items.map((it, i) => answered(it, ok(it, i))) });
}

/** Synthetic fresh questions for one objective (what /api/practice would return). */
function freshFor(row: ProfileRow, n: number, tag: string) {
  return Array.from({ length: n }, (_, k) => ({
    id: questionId(`${tag} ${row.id} ${k}`, 'x'),
    o: row.historyId,
    lecture: row.lectureTitle,
    stem: `${tag} ${row.id} ${k}`,
    options: ['x', 'y', 'z', 'w'],
    answer: 'A' as const,
    rationale: 'r',
    createdAt: T0,
  }));
}

describe('stable ids', () => {
  it('objective ids ignore markup, case and spacing; question ids ignore letter order', () => {
    expect(objectiveId('CKD', 'Apply **IRIS** staging')).toBe(objectiveId(' ckd ', 'apply IRIS  staging'));
    expect(objectiveId('CKD', 'Apply IRIS staging')).not.toBe(objectiveId('Hypertension', 'Apply IRIS staging'));
    expect(questionId('Stem?', 'Stage III')).toBe(questionId('stem ?', '*Stage III*'));
    const g = makeGuide();
    const m = g.lectures[0].mcqs[0];
    const reshuffled = { ...m, options: [...m.options].reverse(), answer: (['D', 'C', 'B', 'A'] as const)['ABCD'.indexOf(m.answer)] };
    expect(mcqId({ ...reshuffled, id: undefined })).toBe(m.id);
  });

  it('new guides store ids; legacy files get the same ids on load', () => {
    const g = makeGuide();
    expect(g.lectures[0].objectives.every((o) => o.id?.startsWith('o_'))).toBe(true);
    expect(g.lectures[0].mcqs.every((q) => q.id?.startsWith('q_'))).toBe(true);
    expect(withStableIds(legacy(g))).toEqual(g);
    expect(sourceObjectives(legacy(g)).map((o) => o.id)).toEqual(sourceObjectives(g).map((o) => o.id));
  });

  it('survive export to a quiz file and re-import, and a regenerated guide with the same objectives', () => {
    const g = makeGuide();
    const reopened = parseOpenedFile(JSON.stringify(toQuizFile(legacy(g))));
    if (reopened.kind !== 'quiz') throw new Error('expected quiz');
    expect(sourceItems(reopened.quiz, [0, 1, 2, 3]).map((i) => [i.qid, i.objectiveId])).toEqual(
      sourceItems(g, [0, 1, 2, 3]).map((i) => [i.qid, i.objectiveId]),
    );
    // Regenerating shuffles letters with another seed; ids don't move.
    const regenerated = postprocessLecture(structuredClone(fixture.lectures[0]), { cfg, seedKey: 'other', sourceName: null });
    expect(regenerated.objectives.map((o) => o.id)).toEqual(g.lectures[0].objectives.map((o) => o.id));
    expect(regenerated.mcqs.map((m) => m.id)).toEqual(g.lectures[0].mcqs.map((m) => m.id));
  });

  it('drops a malformed stored id instead of rejecting the file', () => {
    const g = makeGuide();
    const tampered = JSON.parse(JSON.stringify({ version: 1, guides: [g] }));
    tampered.guides[0].lectures[0].objectives[0].id = '__proto__';
    tampered.guides[0].lectures[0].mcqs[0].id = 'x'.repeat(500);
    const opened = parseOpenedFile(JSON.stringify(tampered));
    if (opened.kind !== 'guide') throw new Error('expected guide');
    const lec = opened.bundle.guides[0].lectures[0];
    expect(lec.objectives[0].id).toBeUndefined();
    expect(sourceObjectives(opened.bundle.guides[0])[0].id).toBe(g.lectures[0].objectives[0].id);
    expect(mcqId(lec.mcqs[0])).toBe(g.lectures[0].mcqs[0].id);
  });
});

describe('objective association', () => {
  it('maps each question to its objective via objectiveRef', () => {
    const g = makeGuide();
    const items = sourceItems(g, [0]);
    const objs = sourceObjectives(g);
    expect(items).toHaveLength(15);
    items.forEach((it, i) => {
      const ref = g.lectures[0].mcqs[i].objectiveRef;
      expect(it.objectiveId).toBe(ref === null ? null : objs[ref].id);
    });
  });

  it('older quiz exports without objective lists fall back to stable "Objective N" placeholders', () => {
    const q = toQuizFile(makeGuide());
    const old = { ...q, lectures: q.lectures.map(({ objectives: _o, ...l }) => ({ ...l, mcqs: l.mcqs.map(({ id: _i, ...m }) => m) })) };
    const opened = parseOpenedFile(JSON.stringify(old));
    if (opened.kind !== 'quiz') throw new Error('expected quiz');
    const objs = sourceObjectives(opened.quiz).filter((o) => o.lectureIndex === 0);
    expect(objs.map((o) => o.text)).toEqual(['Objective 1', 'Objective 2', 'Objective 3', 'Objective 4']);
    const items = sourceItems(opened.quiz, [0]);
    expect(items.every((it) => it.objectiveId && objs.some((o) => o.id === it.objectiveId))).toBe(true);
  });

  it('carries progress over to a regenerated guide whose objective wording changed slightly', () => {
    const g = makeGuide();
    const items = sourceItems(g, [0]);
    const h = take(emptyHistory(), items, () => true, T0);
    const reworded = structuredClone(legacy(g));
    reworded.lectures[0].title = `${g.lectures[0].title} (2026)`;
    reworded.lectures[0].objectives = reworded.lectures[0].objectives.map((o) => ({ ...o, objective: `${o.objective}.` }));
    const aliases = resolveAliases(h, sourceObjectives(reworded));
    const newIds = sourceObjectives(reworded).filter((o) => o.lectureIndex === 0);
    expect(newIds.every((o) => aliases.get(o.id) === objectiveId(g.lectures[0].title, g.lectures[0].objectives[o.index].objective))).toBe(true);
    // Unrelated objectives are not merged.
    expect(sourceObjectives(reworded).filter((o) => o.lectureIndex === 1).some((o) => aliases.has(o.id))).toBe(false);
  });
});

describe('assessment scoring', () => {
  const at = (sessionIdx: number, ok: boolean, fresh = true, q = `q_${sessionIdx}x${Math.random().toString(36).slice(2, 8)}`) => ({
    q,
    o: 'o_test1',
    s: `s_sess${sessionIdx}`,
    at: T0 + sessionIdx * DAY,
    ok,
    fresh,
  });
  const stats = (xs: ReturnType<typeof at>[], now = T0 + 10 * DAY) => objectiveStats('o_test1', xs, { now });

  it('never calls one answer mastery or incompetence', () => {
    expect(stats([at(0, true)]).status).toBe('insufficient');
    expect(stats([at(0, false)]).status).toBe('insufficient');
    expect(stats([]).status).toBe('unassessed');
  });

  it('needs several consistent independent answers to show understanding', () => {
    expect(stats([at(0, true), at(0, true)]).status).toBe('insufficient');
    expect(stats([at(0, true), at(0, true), at(0, true)], T0 + DAY).status).toBe('demonstrated');
    expect(stats([at(0, true), at(0, false), at(0, true)]).status).toBe('insufficient'); // mixed: more evidence needed
    expect(stats([at(0, false), at(0, false)]).status).toBe('reinforce');
    expect(stats([at(0, true), at(0, false), at(0, false)]).status).toBe('reinforce');
  });

  it('weighs repeats far less than new questions', () => {
    const missed = [at(0, false), at(0, false), at(0, true)];
    const retried = [...missed, { ...at(1, true, false), q: missed[0].q }, { ...at(1, true, false), q: missed[1].q }];
    const s = stats(retried);
    expect(s.independent).toBe(3);
    expect(s.repeats).toBe(2);
    expect(s.status).not.toBe('demonstrated'); // getting the same questions right on retry isn't proof
    // The same improvement on new questions does count.
    const fresh = [...missed, at(1, true), at(1, true), at(1, true)];
    expect(stats(fresh).estimate).toBeGreaterThan(s.estimate);
  });

  it('shows improvement and forgetting across sessions', () => {
    const early = [at(0, false), at(0, true), at(0, false)];
    expect(stats(early).status).toBe('reinforce');
    const later = [...early, at(1, true), at(1, true), at(1, true), at(2, true), at(2, true)];
    expect(stats(later, T0 + 3 * DAY).status).toBe('demonstrated');
    const forgot = [...later, at(5, false), at(5, false)];
    expect(stats(forgot, T0 + 6 * DAY).status).not.toBe('demonstrated');
  });

  it('flags demonstrated objectives for retention checks on a widening schedule', () => {
    const shown = [at(0, true), at(0, true), at(0, true)];
    expect(stats(shown, T0 + 6 * DAY).status).toBe('demonstrated');
    expect(stats(shown, T0 + 7 * DAY).status).toBe('retention');
    const sessions = new Map([['s_sess8', { id: 's_sess8', at: T0 + 8 * DAY, mode: 'retention' as const, title: '', total: 2, correct: 2, fresh: 2, freshCorrect: 2 }]]);
    const passed = [...shown, at(8, true), at(8, true)];
    expect(objectiveStats('o_test1', passed, { now: T0 + 15 * DAY, sessions }).status).toBe('demonstrated'); // 14 days now
    expect(objectiveStats('o_test1', passed, { now: T0 + 23 * DAY, sessions }).status).toBe('retention');
  });

  it('is deterministic', () => {
    const xs = [at(0, true), at(1, false), at(1, true), at(2, true)];
    expect(stats(xs)).toEqual(stats(structuredClone(xs)));
  });
});

describe('history persistence', () => {
  it('marks first answers fresh and re-encounters as repeats', () => {
    const g = makeGuide();
    const items = sourceItems(g, [0]).slice(0, 5);
    let h = take(emptyHistory(), items, () => false, T0);
    h = take(h, items, () => true, T0 + DAY, 'retry');
    expect(h.attempts.filter((a) => a.fresh)).toHaveLength(5);
    expect(h.attempts.filter((a) => !a.fresh)).toHaveLength(5);
    expect(h.sessions.map((s) => [s.mode, s.correct, s.fresh])).toEqual([
      ['comprehensive', 0, 5],
      ['retry', 5, 0],
    ]);
    expect(Object.values(h.questions).every((q) => q.seen === 2 && q.lastCorrect)).toBe(true);
  });

  it('round-trips through JSON and merges without double counting', () => {
    const g = makeGuide();
    const items = sourceItems(g, [0, 1]);
    const h = take(emptyHistory(), items, (_, i) => i % 3 !== 0, T0);
    const reloaded = parseHistory(JSON.parse(JSON.stringify(h)));
    expect(reloaded).toEqual(h);
    const merged = mergeHistory(h, reloaded);
    expect(merged.attempts).toHaveLength(h.attempts.length);
    expect(merged.sessions).toHaveLength(1);
    // Two devices that each saw the same question: only the earlier answer is fresh.
    const deviceB = take(emptyHistory(), items.slice(0, 2), () => true, T0 + DAY);
    const both = mergeHistory(h, deviceB);
    expect(both.attempts.filter((a) => a.q === items[0].qid).map((a) => a.fresh)).toEqual([true, false]);
    expect(both.sessions.find((s) => s.at === T0 + DAY)?.fresh).toBe(0);
  });

  it('resets one guide’s objectives and keeps the rest', () => {
    const g = makeGuide();
    const h = take(emptyHistory(), sourceItems(g, [0, 1]), () => true, T0);
    const ids = sourceObjectives(g).filter((o) => o.lectureIndex === 0).map((o) => o.id);
    const r = resetObjectives(h, ids, T0 + DAY);
    expect(r.attempts.every((a) => !ids.includes(a.o!))).toBe(true);
    expect(r.attempts.length).toBe(15);
    expect(r.sessions[0].total).toBe(15);
    expect(Object.keys(r.objectives).some((id) => ids.includes(id))).toBe(false);
  });

  it('caps storage by dropping the oldest entries', () => {
    const h = emptyHistory();
    for (let i = 0; i < LIMITS.attempts + 10; i++) h.attempts.push({ q: 'q_aa', o: null, s: 's_aaaa', at: i, ok: true, fresh: false });
    expect(enforceLimits(h).attempts[0].at).toBe(10);
  });
});

describe('import validation', () => {
  const valid = () => JSON.parse(JSON.stringify(take(emptyHistory(), sourceItems(makeGuide(), [0]), () => true, T0)));

  it('accepts a valid file', () => expect(parseHistory(valid()).attempts).toHaveLength(15));

  it('rejects other files, newer versions, bad ids, prototype keys, and oversized data', () => {
    expect(() => parseHistory({ hello: 1 })).toThrow(/not a StudySweet progress file/);
    expect(() => parseHistory({ ...valid(), version: 2 })).toThrow(/newer version/);
    // A prototype key is dropped, never assigned.
    const proto = JSON.parse(JSON.stringify(valid()).replace('"objectives":{', '"objectives":{"__proto__":{"text":"x","lecture":"y"},'));
    const safe = parseHistory(proto);
    expect(Object.keys(safe.objectives)).not.toContain('__proto__');
    expect(({} as Record<string, unknown>).text).toBeUndefined();
    const badSession = valid();
    badSession.attempts[0].s = 'not a session';
    expect(() => parseHistory(badSession)).toThrow(/damaged/);
    const huge = valid();
    huge.attempts = Array.from({ length: LIMITS.attempts + 1 }, () => huge.attempts[0]);
    expect(() => parseHistory(huge)).toThrow(/damaged or too large/);
    const longStem = valid();
    (Object.values(longStem.questions)[0] as { stem: string }).stem = 'x'.repeat(5000);
    expect(() => parseHistory(longStem)).toThrow();
  });

  it('re-derives fresh flags rather than trusting the file', () => {
    const v = valid();
    v.attempts.push({ ...v.attempts[0], s: 's_later1', at: T0 + DAY, fresh: true });
    v.sessions.push({ ...v.sessions[0], id: 's_later1', at: T0 + DAY });
    const h = parseHistory(v);
    expect(h.attempts.filter((a) => a.q === v.attempts[0].q).map((a) => a.fresh)).toEqual([true, false]);
  });

  it('validates practice requests', () => {
    const ok = {
      mode: 'targeted',
      lectures: [{ title: 'CKD', reference: 'text' }],
      targets: [{ objectiveId: 'o_abc123', lecture: 0, objective: 'Stage CKD', count: 3 }],
      avoid: [],
    };
    expect(PracticeRequestSchema.safeParse(ok).success).toBe(true);
    const bad = (patch: object) => PracticeRequestSchema.safeParse({ ...ok, ...patch }).success;
    expect(bad({ targets: [{ ...ok.targets[0], objectiveId: '__proto__' }] })).toBe(false);
    expect(bad({ targets: [{ ...ok.targets[0], lecture: 1 }] })).toBe(false);
    expect(bad({ targets: [{ ...ok.targets[0], count: 6 }] })).toBe(false);
    expect(bad({ targets: Array.from({ length: 5 }, (_, i) => ({ ...ok.targets[0], objectiveId: `o_abc12${i}`, count: 3 })) })).toBe(false); // > MAX_GENERATE
    expect(bad({ lectures: [{ title: 'CKD', reference: 'x'.repeat(40_001) }] })).toBe(false);
    expect(bad({ mode: 'everything' })).toBe(false);
  });
});

describe('duplicate detection', () => {
  const seen = { stem: 'A 14-year-old cat has creatinine 2.0 mg/dL and SDMA 30 µg/dL with USG 1.014. IRIS stage?', answer: 'Stage III' };

  it('catches rewordings and same-template questions with the same answer', () => {
    expect(isNearDuplicate({ stem: 'What IRIS stage is a 14-year-old cat with SDMA 30 µg/dL, creatinine 2.0 mg/dL and USG 1.014?', answer: 'Stage III' }, seen)).toBe('paraphrase');
    expect(isNearDuplicate({ stem: 'A 9-year-old cat has creatinine 2.2 mg/dL and SDMA 28 µg/dL with USG 1.020. IRIS stage?', answer: 'Stage III' }, seen)).toBe('same-answer');
    expect(isNearDuplicate({ ...seen, stem: `  ${seen.stem.toUpperCase()} ` }, seen)).toBe('identical');
  });

  it('lets through new scenarios and genuinely different applications', () => {
    // Same vignette shape, new values, different answer: new reasoning, so allowed.
    expect(isNearDuplicate({ stem: 'A 9-year-old cat has creatinine 5.2 mg/dL and SDMA 22 µg/dL. IRIS stage?', answer: 'Stage IV' }, seen)).toBeNull();
    expect(isNearDuplicate({ stem: 'Which finding is required before applying IRIS staging to an azotemic dog?', answer: 'Stable chronic disease' }, seen)).toBeNull();
    expect(isNearDuplicate({ stem: 'A dog with UPC 0.8 and SBP 165 mmHg: which substage applies?', answer: 'Borderline proteinuric, hypertensive' }, seen)).toBeNull();
  });

  it('filters against a corpus and within the batch', () => {
    const { kept, dropped } = filterDuplicates(
      [{ stem: 'Brand new question about phosphate binders in cats', answer: 'Aluminium hydroxide' }, { stem: 'Brand new question about phosphate binders in cats!', answer: 'x' }, seen],
      [seen],
    );
    expect(kept).toHaveLength(1);
    expect(dropped.map((d) => d.reason).sort()).toEqual(['identical', 'identical']);
  });
});

describe('adaptive selection', () => {
  const g = makeGuide();
  const all = [0, 1, 2, 3];
  const objs = sourceObjectives(g);

  it('comprehensive covers every objective and prefers unseen questions', () => {
    const pool = sourceItems(g, all);
    const pick = selectComprehensive(pool, emptyHistory(), 30);
    expect(pick).toHaveLength(30);
    const covered = new Set(pick.map((p) => p.objectiveId));
    const withQuestions = objs.filter((o) => pool.some((it) => it.objectiveId === o.id));
    expect(withQuestions.length).toBeGreaterThan(20);
    expect(withQuestions.every((o) => covered.has(o.id))).toBe(true);
    const h = take(emptyHistory(), pick, () => true, T0);
    const second = selectComprehensive(pool, h, 30);
    expect(second.filter((it) => h.questions[it.qid])).toHaveLength(0); // all 30 are new
    expect(selectComprehensive(pool, emptyHistory(), 1000)).toHaveLength(60);
  });

  it('retry missed takes only questions whose latest answer was wrong', () => {
    const pool = sourceItems(g, all);
    let h = take(emptyHistory(), pool.slice(0, 10), (_, i) => i >= 3, T0);
    expect(selectRetryMissed(pool, h).map((i) => i.qid)).toEqual(pool.slice(0, 3).map((i) => i.qid));
    h = take(h, pool.slice(0, 1), () => true, T0 + DAY, 'retry');
    expect(selectRetryMissed(pool, h)).toHaveLength(2);
  });

  it('targeted focuses on weak objectives, keeps a strong one, uses only unseen questions, and asks for the rest', () => {
    const pool = sourceItems(g, all);
    const weakObj = objs[2]; // CKD objective 3 (has 8 questions)
    const h = take(emptyHistory(), pool, (it) => it.objectiveId !== weakObj.id, T0);
    const rows = profileFor(h, objs, T0 + DAY);
    const plan = planTargeted(pool, rows, h, 10);
    expect(plan.allocations[0].row.id).toBe(weakObj.id);
    expect(plan.allocations[0].count).toBeGreaterThanOrEqual(3);
    expect(plan.items.every((it) => !h.questions[it.qid])).toBe(true);
    const strong = plan.allocations.filter((a) => ['demonstrated', 'retention'].includes(a.row.stats.status));
    expect(strong.length).toBeGreaterThanOrEqual(1);
    expect(plan.allocations.reduce((n, a) => n + a.count, 0)).toBe(10);
    // Where unseen questions run out, the shortfall becomes a generation request (capped).
    expect(plan.items.length + plan.generate.reduce((n, x) => n + x.count, 0)).toBeLessThanOrEqual(10);
    expect(plan.generate.reduce((n, x) => n + x.count, 0)).toBeLessThanOrEqual(MAX_GENERATE);
  });

  it('retention checks only demonstrated objectives, longest-unchecked first', () => {
    const pool = sourceItems(g, [0]);
    const h = take(emptyHistory(), pool, () => true, T0);
    const rows = profileFor(h, objs.filter((o) => o.lectureIndex === 0), T0 + 8 * DAY);
    const plan = planRetention(pool, rows, h);
    expect(plan.allocations.length).toBeGreaterThan(0);
    expect(plan.allocations.every((a) => ['demonstrated', 'retention'].includes(a.row.stats.status))).toBe(true);
    expect(plan.items).toHaveLength(0); // everything in the lecture has been seen
    expect(plan.generate.length).toBe(plan.allocations.length);
  });

  it('builds a bounded practice request from guide text without leaking history answers', () => {
    const pool = sourceItems(g, all);
    const h = take(emptyHistory(), pool.slice(0, 30), (_, i) => i % 2 === 0, T0);
    const rows = profileFor(h, objs, T0 + DAY);
    const plan = planTargeted(pool, rows, h, 10);
    const ids = new Set(plan.generate.map((x) => x.row.historyId));
    const req = buildPracticeRequest({ source: g, mode: 'targeted', generate: plan.generate, avoid: avoidList(pool, Object.values(h.questions), ids) });
    const parsed = PracticeRequestSchema.parse(req);
    expect(parsed.targets.map((t) => t.objectiveId)).toEqual(plan.generate.map((x) => x.row.historyId));
    expect(parsed.lectures[0].reference).toContain('Learning objectives');
    expect(parsed.avoid.length).toBeGreaterThan(0);
    expect(JSON.stringify(parsed)).not.toMatch(/"ok"|lastCorrect|s_test/); // no answer history is sent
  });
});

describe('success criteria: 73% → targeted review → measurable improvement', () => {
  it('identifies missed concepts, targets them with fresh questions, and tells learning from repetition', () => {
    const g = makeGuide();
    const objs = sourceObjectives(g);
    const pool = sourceItems(g, [0, 1, 2, 3]);
    const assessment = selectComprehensive(pool, emptyHistory(), 30);
    // Weak on two concepts: every question on them wrong; everything else right except one slip.
    // Two concepts with 2 questions each in this sample (CKD objective 3, Proteinuria objective 4).
    const weak = new Set([objs[2].id, objs[7].id]);
    expect(assessment.filter((it) => it.objectiveId === objs[2].id)).toHaveLength(2);
    expect(assessment.filter((it) => it.objectiveId === objs[7].id)).toHaveLength(2);
    const weakCount = assessment.filter((it) => weak.has(it.objectiveId!)).length;
    let slips = 30 - 22 - weakCount; // aim for 22/30 = 73%
    let h = take(emptyHistory(), assessment, (it) => !weak.has(it.objectiveId!) && !(slips-- > 0), T0);
    const s0 = h.sessions[0];
    expect(Math.round((s0.correct / s0.total) * 100)).toBe(73);

    // 1. Missed concepts are identified, weakest first.
    let rows = profileFor(h, objs, T0 + DAY);
    const top = reviewPriorities(rows).slice(0, 2).map((r) => r.id);
    expect(new Set(top)).toEqual(weak);

    // 2. Retrying the same missed questions correctly doesn't count as understanding.
    h = take(h, selectRetryMissed(pool, h), () => true, T0 + DAY, 'retry');
    rows = profileFor(h, objs, T0 + DAY);
    for (const id of weak) expect(rows.find((r) => r.id === id)!.stats.status).toBe('reinforce');

    // 3. Targeted assessments with fresh questions do. The first one goes straight to the weak concepts.
    const estimate = (id: string) => rows.find((r) => r.id === id)!.stats.estimate;
    const before = [...weak].map(estimate);
    let sessions = 0;
    for (let day = 2; [...weak].some((id) => rows.find((r) => r.id === id)!.stats.status !== 'demonstrated') && sessions < 5; day++) {
      const plan = planTargeted(pool, rows, h, 10);
      if (sessions === 0) expect(plan.allocations.slice(0, 2).map((a) => a.row.id).sort()).toEqual([...weak].sort());
      const fresh = plan.generate.flatMap((x) => freshFor(x.row, x.count, `day${day}`));
      h = { ...h, bank: [...h.bank, ...fresh] };
      const items = [...plan.items, ...bankItems(fresh, rows)];
      expect(items.every((it) => !h.questions[it.qid])).toBe(true); // never a question seen before
      h = take(h, items, () => true, T0 + day * DAY, 'targeted');
      rows = profileFor(h, objs, T0 + day * DAY);
      sessions++;
    }
    expect(sessions).toBeLessThanOrEqual(4);
    for (const id of weak) expect(rows.find((r) => r.id === id)!.stats.status).toBe('demonstrated');
    [...weak].forEach((id, i) => expect(estimate(id)).toBeGreaterThan(before[i] + 0.3));
    const targeted = h.sessions.filter((s) => s.mode === 'targeted');
    expect(targeted.every((s) => s.fresh === s.total && s.freshCorrect === s.total)).toBe(true);
    expect(DEFAULT_GENERATION_CONFIG.output).toBe('guide');
  });
});
