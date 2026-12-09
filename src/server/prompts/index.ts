import fs from 'node:fs';
import path from 'node:path';
import { DEPTH_PRESETS, type GenerationConfig } from '@/lib/config';

const PROMPT_DIR = path.join(process.cwd(), 'src', 'server', 'prompts');
const cache = new Map<string, string>();

function load(name: string): string {
  let t = cache.get(name);
  if (t === undefined) {
    t = fs.readFileSync(path.join(PROMPT_DIR, `${name}.md`), 'utf8');
    cache.set(name, t);
  }
  return t;
}

export function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, k: string) => {
    if (!(k in vars)) throw new Error(`prompt variable missing: ${k}`);
    return String(vars[k]);
  });
}

function sectionRules(cfg: GenerationConfig): string {
  const s = cfg.sections;
  const rules = [
    '- `objectives`: always required.',
    s.keyTables
      ? '- `keyTables`: drug tables, comparison tables, staging tables, worked lab/case tables, as the content warrants.'
      : '- `keyTables`: return an empty list.',
    s.cases
      ? '- `cases`: answer every case or practice question in the deck (empty list if none).'
      : '- `cases`: return an empty list and `casesTitle` null.',
    s.pearls
      ? '- `pearls`: clinical pearls table (Topic | Pearl | Exam trap). The trap names the specific confusion an exam would test.'
      : '- `pearls`: return an empty list.',
    s.knowForExam
      ? '- `knowForExam`: the "Know for the exam" box, short check-list bullets (no ✓ characters; the renderer adds them).'
      : '- `knowForExam`: return an empty list.',
    s.rapidReview ? '- `rapidReview`: night-before rapid review lines.' : '- `rapidReview`: return an empty list.',
    '- `supplementBox`: only for "no questions from this section" material (else null).',
    '- `notes`: every correction, discrepancy, addition, and unreadable slide.',
  ];
  return rules.join('\n');
}

/** The system prompt is identical for generate and verify calls so the provider can cache the PDF prefix. */
export function systemPrompt(cfg: GenerationConfig): string {
  const d = DEPTH_PRESETS[cfg.depth];
  return fill(load('system'), {
    subject: cfg.subject,
    examStyle: cfg.examStyle,
    emDashRule: cfg.avoidEmDashes
      ? '- Never use em dashes (—). Use colons, commas, semicolons, or parentheses instead.'
      : '',
    depthName: cfg.depth,
    depthObjectives: d.objectives,
    depthKeyTables: d.keyTables,
    depthPearls: d.pearls,
    depthKnow: d.knowForExam,
    depthLength: d.length,
    depthWords: d.words,
    sectionRules: sectionRules(cfg),
    customInstructions: cfg.customInstructions.trim()
      ? `\n# Additional instructions from the student\n\n${cfg.customInstructions.trim()}\n`
      : '',
  });
}

export function lecturePrompt(cfg: GenerationConfig, pageRangeNote = ''): string {
  return fill(load('lecture'), {
    mcqCount: cfg.mcqsPerLecture,
    mcqZeroNote: cfg.mcqsPerLecture === 0 ? ' (Zero: return an empty `mcqs` list.)' : '',
    pageRangeNote: pageRangeNote ? `\n${pageRangeNote}\n` : '',
  });
}

export function chunkPrompt(v: {
  firstPage: number;
  lastPage: number;
  totalPages: number;
  fileName: string;
  partIndex: number;
  partCount: number;
  mcqCount: number;
}): string {
  return fill(load('chunk'), v);
}

export function mergePrompt(v: { partCount: number; fileName: string; totalPages: number; mcqCount: number; partsJson: string }) {
  return fill(load('merge'), v);
}

export function verifyPrompt(sectionJson: string): string {
  return fill(load('verify'), { sectionJson });
}

export function combinePrompt(v: {
  lectureCount: number;
  mcqTotal: number;
  courseLabel?: string;
  coverSummary: boolean;
  sectionsJson: string;
}): string {
  return fill(load('combine'), {
    lectureCount: v.lectureCount,
    mcqTotal: v.mcqTotal,
    courseLabelHint: v.courseLabel ? `${v.courseLabel} | ` : '',
    coverRule: v.coverSummary
      ? '{ heading, table }: the one cross-lecture table to know. Choose whichever fits the content best: a comparison table (heading like "The comparison table to know cold"; one column per lecture topic or entity) or a "Numbers you must memorize" table (rows = cutoffs, doses, targets; columns such as Item | Dogs | Cats | Notes). Keep it to one page (about 8 to 16 rows).'
      : 'null.',
    sectionsJson: v.sectionsJson,
  });
}

/** Appended to the lecture prompt for the first half of a split generation. */
export function contentOnlyNote(): string {
  return 'For this response, produce every part of the section EXCEPT the MCQs: they are written in a separate step, so leave them out.';
}

export function mcqsPrompt(objectives: Array<{ objective: string }>, mcqCount: number): string {
  return fill(load('mcqs'), {
    mcqCount,
    objectives: objectives.map((o, i) => `${i}: ${o.objective}`).join('\n'),
  });
}

export function repairPrompt(error: string, json: string): string {
  return fill(load('repair'), { error, json });
}
