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

function guideRules(cfg: GenerationConfig): string {
  const d = DEPTH_PRESETS[cfg.depth];
  return [
    `# Depth: ${cfg.depth}`,
    '',
    `- Objectives: ${d.objectives}`,
    `- Key tables: ${d.keyTables}`,
    `- Clinical pearls rows: ${d.pearls}`,
    `- Know-for-the-exam bullets: ${d.knowForExam}`,
    `- Target length per lecture: ${d.length}; ${d.words}. Stay compact: one tight line beats a paragraph. Don't restate the same fact in several sections.`,
    '',
    '# Sections',
    '',
    sectionRules(cfg),
  ].join('\n');
}

const QUIZ_RULES = `# Quiz-only mode

Produce practice questions only (no study-guide sections). Questions must be answerable from the lecture alone, test understanding of the testable facts (numbers, doses, cutoffs, mechanisms, differentials, next steps), and cover the whole lecture. Rationales carry the teaching: say why the answer is right and, when useful, why the tempting distractor is wrong.`;

/** The system prompt is identical for every call on a lecture in a given mode. */
export function systemPrompt(cfg: GenerationConfig): string {
  const quiz = cfg.output === 'quiz';
  return fill(load('system'), {
    role: quiz
      ? `You write exam-quality practice questions for ${cfg.subject} students from lecture slides.`
      : `You write compact, exam-ready study guides for ${cfg.subject} students from lecture slides.`,
    examStyle: cfg.examStyle,
    emDashRule: cfg.avoidEmDashes
      ? '- Never use em dashes (—). Use colons, commas, semicolons, or parentheses instead.'
      : '',
    outputRules: quiz ? QUIZ_RULES : guideRules(cfg),
    customInstructions: cfg.customInstructions.trim()
      ? `\n# Additional instructions from the student\n\n${cfg.customInstructions.trim()}\n`
      : '',
  });
}

export function quizPrompt(cfg: GenerationConfig, pageRangeNote = ''): string {
  return fill(load('quiz'), {
    mcqCount: cfg.mcqsPerLecture,
    pageRangeNote: pageRangeNote ? `\n${pageRangeNote}\n` : '',
  });
}

export function quizMergePrompt(v: { partCount: number; fileName: string; totalPages: number; mcqCount: number; partsJson: string }) {
  return fill(load('quizMerge'), v);
}

export function quizMorePrompt(objectives: Array<{ objective: string }>, stems: string[], mcqCount: number): string {
  return fill(load('quizMore'), {
    mcqCount,
    objectives: objectives.map((o, i) => `${i}: ${o.objective}`).join('\n'),
    stems: stems.map((s) => `- ${s}`).join('\n'),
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

export type PracticeTarget = { lecture: string; objective: string; count: number };

/** One line per target. Objective and lecture text come from the learner's files: flattened to one line each. */
function practiceTargets(targets: PracticeTarget[]): string {
  const line = (s: string) => s.replace(/\s+/g, ' ').trim();
  return targets.map((t, i) => `${i}: (${t.count} question${t.count === 1 ? '' : 's'}) [${line(t.lecture)}] ${line(t.objective)}`).join('\n');
}

function practiceAvoid(avoid: Array<{ stem: string; answer: string }>): string {
  return avoid.length ? avoid.map((a) => `- ${a.stem}${a.answer ? ` (answer: ${a.answer})` : ''}`).join('\n') : '(none)';
}

const PRACTICE_MODE_RULE = {
  targeted:
    'The learner has struggled with these objectives: aim each question at the core idea of its objective and the confusion most likely behind wrong answers, and make the rationale teach the distinction.',
  retention:
    'This is a retention check on objectives the learner has already shown they understand: test the same concepts in a fresh context, at exam level, with no hints from earlier questions.',
} as const;

export function practicePrompt(v: {
  mode: 'targeted' | 'retention';
  count: number;
  targets: PracticeTarget[];
  reference: string;
  avoid: Array<{ stem: string; answer: string }>;
}): string {
  return fill(load('practice'), {
    count: v.count,
    modeRule: PRACTICE_MODE_RULE[v.mode],
    targets: practiceTargets(v.targets),
    reference: v.reference,
    avoid: practiceAvoid(v.avoid),
  });
}

export function practiceVerifyPrompt(v: {
  targets: PracticeTarget[];
  reference: string;
  avoid: Array<{ stem: string; answer: string }>;
  questionsJson: string;
}): string {
  return fill(load('practiceVerify'), {
    targets: practiceTargets(v.targets),
    reference: v.reference,
    avoid: practiceAvoid(v.avoid),
    questionsJson: v.questionsJson,
  });
}
