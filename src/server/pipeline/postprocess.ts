import type { GenerationConfig } from '@/lib/config';
import type { LectureDraft, LectureSection, McqDraft, Note, Table } from '@/lib/guide-schema';
import { richToPlain, stripEmphasis, stripHtml } from '@/lib/richtext';
import { assignBalancedLetters } from '@/lib/shuffle';
import { lectureObjectiveIds, questionId } from '@/lib/ids';

/** Replace em dashes: " — " between clauses → "; ", bare "—" → ", ". */
export function removeEmDashes(s: string): string {
  return s
    .replace(/\s+[—―]\s+/g, '; ')
    .replace(/^[—―]\s*/g, '')
    .replace(/\s*[—―]$/g, '')
    .replace(/\s*[—―]\s*/g, ', ');
}

export function cleanText(s: string, avoidEmDashes: boolean): string {
  let out = stripHtml(s).replace(/[ \t]+/g, ' ').trim();
  if (avoidEmDashes) out = removeEmDashes(out);
  return out;
}

/** Deep-map every string in a JSON-like value. */
export function mapStrings<T>(value: T, fn: (s: string) => string): T {
  if (typeof value === 'string') return fn(value) as T;
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, fn)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, fn)])) as T;
  }
  return value;
}

export type FixLog = string[];

export function fixTable(t: Table, log: FixLog, where: string): Table | null {
  // Keep column indices (not just labels) so cells stay aligned when an
  // empty header column is dropped.
  let keep = t.columns.map((_, i) => i).filter((i) => t.columns[i].trim() !== '' || i < 2);
  if (keep.length < 2 || t.rows.length === 0) {
    log.push(`${where}: dropped table "${t.title}" (needs ≥2 columns and ≥1 row)`);
    return null;
  }
  if (keep.length > 6) {
    log.push(`${where}: truncated "${t.title}" to 6 columns`);
    keep = keep.slice(0, 6);
  }
  const rows = t.rows
    .filter((r) => r.some((c) => c.trim() !== ''))
    .map((r) => {
      if (r.length !== t.columns.length) log.push(`${where}: fixed row length in "${t.title}" (${r.length} → ${t.columns.length})`);
      return keep.map((i) => r[i] ?? '');
    });
  return { ...t, columns: keep.map((i) => t.columns[i]), rows };
}

const norm = (s: string) => stripEmphasis(s).replace(/\s+/g, ' ').trim().toLowerCase();

/** Returns a cleaned MCQ, or null (with a reason) if it must be dropped. */
export function validateMcq(q: McqDraft): { mcq: McqDraft | null; reason?: string } {
  const correct = q.correct.trim();
  if (!q.stem.trim() || !correct) return { mcq: null, reason: 'empty stem or answer' };
  const seen = new Set([norm(correct)]);
  const distractors: string[] = [];
  for (const d of q.distractors) {
    const n = norm(d);
    if (!n) continue;
    if (n === norm(correct)) return { mcq: null, reason: 'correct answer repeated as a distractor' };
    if (seen.has(n)) continue; // duplicate distractor: skip it
    seen.add(n);
    distractors.push(d.trim());
  }
  if (distractors.length < 3) return { mcq: null, reason: 'fewer than 3 distinct distractors' };
  const banned = /\b(all|none) of the above\b/i;
  if ([correct, ...distractors].some((o) => banned.test(o))) {
    return { mcq: null, reason: '"all/none of the above" option' };
  }
  return { mcq: { ...q, correct, distractors: distractors.slice(0, 3) } };
}

/**
 * Deterministic post-processing (no LLM): lint/auto-fix text, fix tables,
 * drop broken MCQs, assign balanced letters, check objective coverage.
 */
export function postprocessLecture(
  draft: LectureDraft,
  opts: { cfg: GenerationConfig; seedKey: string; sourceName: string | null; log?: FixLog },
): LectureSection {
  const { cfg } = opts;
  const log = opts.log ?? [];
  const d = mapStrings(draft, (s) => cleanText(s, cfg.avoidEmDashes));
  const where = d.shortTitle || d.title;
  const notes: Note[] = [...d.notes];

  // Drop empty objectives, remembering old → new indices for MCQ objectiveRefs.
  const refMap = new Map<number, number>();
  const objectives = d.objectives.filter((o, i) => {
    const keep = !!(o.objective.trim() || o.answer.trim());
    if (keep) refMap.set(i, refMap.size);
    return keep;
  });
  if (objectives.length === 0) {
    objectives.push({ objective: 'Core topics', answer: 'No objectives could be extracted from this lecture.' });
    notes.push({ type: 'unreadable', text: 'No learning objectives or core topics could be extracted from this lecture.' });
  }

  const keyTables = cfg.sections.keyTables
    ? d.keyTables.map((t) => fixTable(t, log, where)).filter((t): t is Table => t !== null)
    : [];

  // MCQs: validate, then trim to the configured count.
  const valid: McqDraft[] = [];
  let dropped = 0;
  for (const q of d.mcqs) {
    const { mcq, reason } = validateMcq(q);
    if (mcq) valid.push(mcq);
    else {
      dropped++;
      log.push(`${where}: dropped MCQ (${reason}): ${q.stem.slice(0, 60)}`);
    }
  }
  const target = cfg.mcqsPerLecture;
  const kept = valid.slice(0, target).map((q) => ({
    ...q,
    objectiveRef: q.objectiveRef !== null ? (refMap.get(q.objectiveRef) ?? null) : null,
  }));
  if (kept.length < target) {
    log.push(`${where}: ${kept.length}/${target} MCQs after lint (${dropped} dropped)`);
    if (dropped > 0) {
      notes.push({
        type: 'coverage',
        text: `${dropped} generated question${dropped === 1 ? ' was' : 's were'} removed for having an ambiguous or duplicated answer, leaving ${kept.length} of ${target}.`,
      });
    }
  }
  const lettered = assignBalancedLetters(kept, opts.seedKey);
  // No bold/italics in stems or options: emphasis gives answers away.
  const mcqs = kept.map((q, i) => {
    const stem = stripEmphasis(q.stem);
    return {
      stem,
      options: lettered[i].options.map(stripEmphasis),
      answer: lettered[i].answer,
      rationale: q.rationale,
      objectiveRef: q.objectiveRef,
      // Stable id: stem + correct option (letters are shuffled, so they don't count).
      id: questionId(stem, stripEmphasis(q.correct)),
    };
  });

  // Coverage: only meaningful when there are at least as many MCQs as objectives.
  const quizMode = cfg.output === 'quiz';
  if ((quizMode || d.objectivesKind === 'objectives') && mcqs.length >= objectives.length && mcqs.length > 0) {
    const covered = new Set(mcqs.map((q) => q.objectiveRef).filter((r) => r !== null));
    const missing = objectives.map((_, i) => i).filter((i) => !covered.has(i));
    if (missing.length > 0 && covered.size > 0) {
      const kind = d.objectivesKind === 'objectives' ? 'objective' : 'topic';
      const list = missing.map((i) => `${i + 1}. ${richToPlain(objectives[i].objective)}`).join('; ');
      notes.push({
        type: 'coverage',
        text: `No practice question covers ${missing.length > 1 ? `these ${kind}s` : `this ${kind}`}: ${list}.`,
      });
    }
  }

  const title = d.title || opts.sourceName || 'Lecture';
  return {
    title,
    shortTitle: d.shortTitle || d.title || 'Lecture',
    lecturer: d.lecturer && d.lecturer.trim() ? d.lecturer : null,
    sourceName: opts.sourceName,
    objectivesKind: d.objectivesKind,
    // Stable ids from lecture title + objective text: they survive regeneration and export/import.
    objectives: (() => {
      const ids = lectureObjectiveIds(title, objectives.map((o) => o.objective));
      return objectives.map((o, i) => ({ ...o, id: ids[i] }));
    })(),
    keyTables,
    casesTitle: cfg.sections.cases ? d.casesTitle : null,
    cases: cfg.sections.cases ? d.cases.filter((c) => c.case.trim() || c.answer.trim()) : [],
    pearls: cfg.sections.pearls ? d.pearls.filter((p) => p.topic.trim() || p.pearl.trim()) : [],
    knowForExam: cfg.sections.knowForExam ? d.knowForExam.map((k) => k.replace(/^[✓✔]\s*/, '')).filter(Boolean) : [],
    supplementBox: d.supplementBox && d.supplementBox.bullets.length > 0 ? d.supplementBox : null,
    mcqs,
    rapidReview: cfg.sections.rapidReview ? d.rapidReview.filter((r) => r.fact.trim()) : [],
    notes: dedupeNotes(notes),
  };
}

export function dedupeNotes<T extends { type: string; text: string }>(notes: T[]): T[] {
  const seen = new Set<string>();
  return notes.filter((n) => {
    const k = `${n.type}:${norm(n.text)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
