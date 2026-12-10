import type { GenerationConfig } from '@/lib/config';
import type { CombineDraft, Guide, LectureSection, Note } from '@/lib/guide-schema';
import { cleanText, dedupeNotes, fixTable, mapStrings } from './postprocess';

/** "Laura Rayhel, DVM, MS, DACVIM (SAIM)" → "Dr. Rayhel" (best effort). */
export function creditFromLecturer(lecturer: string | null): string {
  if (!lecturer) return 'the';
  const name = lecturer.split(/[,|]/)[0].trim();
  const isDoctor = /\b(DVM|VMD|PhD|MD|BVSc|DACV\w*)\b/.test(lecturer);
  const last = name.split(/\s+/).pop() ?? name;
  return isDoctor ? `Dr. ${last}` : name;
}

/** A single-lecture guide: title/subtitle come from the lecture itself; no combine call. */
const suffix = (cfg: GenerationConfig) => (cfg.output === 'quiz' ? 'Practice Quiz' : 'Exam Study Guide');

export function buildSingleGuide(lec: LectureSection, cfg: GenerationConfig, model: string): Guide {
  const parts = [
    cfg.courseLabel,
    lec.lecturer,
    '1 lecture',
    `${lec.mcqs.length} ${cfg.output === 'quiz' ? 'questions' : 'MCQs'}${lec.rapidReview.length ? ' + rapid review' : ''}`,
  ].filter(Boolean);
  return {
    title: `${lec.title}: ${suffix(cfg)}`,
    shortTitle: lec.title,
    subtitle: parts.join(' | '),
    sourceCredit: creditFromLecturer(lec.lecturer),
    courseLabel: cfg.courseLabel ?? null,
    cover: null,
    lectures: [lec],
    notes: [],
    generatedAt: new Date().toISOString(),
    config: cfg,
    model,
  };
}

/** Fallback guide-level fields when the combine call is skipped or fails. */
export function fallbackCombine(lectures: LectureSection[], cfg: GenerationConfig): CombineDraft {
  const names = lectures.map((l) => l.shortTitle);
  const topic = names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} and more`;
  const mcqTotal = lectures.reduce((n, l) => n + l.mcqs.length, 0);
  const lecturers = [...new Set(lectures.map((l) => creditFromLecturer(l.lecturer)).filter((c) => c !== 'the'))];
  return {
    title: `${topic}: ${suffix(cfg)}`,
    shortTitle: topic,
    subtitle: [cfg.courseLabel, `${lectures.length} lectures: ${names.join(' → ')}`, `${mcqTotal} ${cfg.output === 'quiz' ? 'questions' : 'MCQs'}`]
      .filter(Boolean)
      .join(' | '),
    sourceCredit: lecturers.join(' and ') || 'the',
    cover: null,
    notes: [],
  };
}

export function buildCombinedGuide(
  lectures: LectureSection[],
  combine: CombineDraft,
  cfg: GenerationConfig,
  model: string,
): Guide {
  const c = mapStrings(combine, (s) => cleanText(s, cfg.avoidEmDashes));
  const log: string[] = [];
  const coverTable = cfg.sections.coverSummary && c.cover ? fixTable(c.cover.table, log, 'cover') : null;
  if (log.length) console.warn('[combine]', log);
  return {
    title: c.title,
    shortTitle: c.shortTitle || c.title,
    subtitle: c.subtitle,
    sourceCredit: c.sourceCredit || 'the',
    courseLabel: cfg.courseLabel ?? null,
    cover: coverTable && c.cover ? { heading: c.cover.heading, table: coverTable } : null,
    lectures,
    notes: dedupeNotes(c.notes as Note[]),
    generatedAt: new Date().toISOString(),
    config: cfg,
    model,
  };
}
