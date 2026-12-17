import { z } from 'zod';
import { GenerationConfigSchema } from './config';

/**
 * Inline text fields ("Rich") allow a tiny markup subset only:
 * `**bold**`, `*italic*`, `_{sub}`, `^{sup}`. See lib/richtext.ts.
 *
 * Two families of schemas live here:
 *  - LLM-facing drafts (`*DraftSchema`): what the model returns. Lenient on
 *    array lengths (strictness is enforced in post-processing), `.nullable()`
 *    instead of `.optional()`, and no unions, so every provider's structured
 *    output mode accepts them.
 *  - Stored guide (`GuideSchema`): the post-processed result the renderer,
 *    quiz, and JSON import use. MCQs carry server-assigned letters.
 */
const Rich = z.string();

/** Stable objective/question ids (see lib/ids.ts). Restricted shape: no prototype keys, bounded length. */
export const ID_RE = /^[oq]_[0-9a-z]{2,24}$/;
/** An optional stored id; an invalid one in an imported file is dropped (recomputed on load), not fatal. */
export const OptionalId = z.string().regex(ID_RE).optional().catch(undefined);

export const TableSchema = z.object({
  title: z.string(),
  columns: z.array(z.string()),
  rows: z.array(z.array(Rich)),
  caption: Rich.nullable(),
});

export const ObjectiveSchema = z.object({ objective: Rich, answer: Rich });
export const CaseSchema = z.object({ case: Rich, question: Rich, answer: Rich });
export const PearlSchema = z.object({ topic: Rich, pearl: Rich, trap: Rich });
export const SupplementBoxSchema = z.object({ title: z.string(), bullets: z.array(Rich) });
export const RapidReviewItemSchema = z.object({ topic: z.string(), fact: Rich });
/** Note types the model may emit. */
export const DRAFT_NOTE_TYPES = ['correction', 'discrepancy', 'added', 'unreadable'] as const;
export const NoteDraftSchema = z.object({ type: z.enum(DRAFT_NOTE_TYPES), text: Rich });
/** Stored notes also include server-generated `coverage` warnings. */
export const NOTE_TYPES = [...DRAFT_NOTE_TYPES, 'coverage'] as const;
export const NoteSchema = z.object({ type: z.enum(NOTE_TYPES), text: Rich });

// ---------- LLM-facing drafts ----------

export const McqDraftSchema = z.object({
  stem: Rich,
  correct: Rich,
  distractors: z.array(Rich),
  rationale: Rich,
  objectiveRef: z.number().int().nullable(),
});

const lectureCommon = {
  title: z.string(),
  shortTitle: z.string(),
  lecturer: z.string().nullable(),
  objectivesKind: z.enum(['objectives', 'coreTopics']),
  objectives: z.array(ObjectiveSchema),
  keyTables: z.array(TableSchema),
  casesTitle: z.string().nullable(),
  cases: z.array(CaseSchema),
  pearls: z.array(PearlSchema),
  knowForExam: z.array(Rich),
  supplementBox: SupplementBoxSchema.nullable(),
  rapidReview: z.array(RapidReviewItemSchema),
  notes: z.array(NoteDraftSchema),
};

export const LectureDraftSchema = z.object({
  ...lectureCommon,
  mcqs: z.array(McqDraftSchema),
});

export const CombineDraftSchema = z.object({
  title: z.string(),
  shortTitle: z.string(),
  subtitle: z.string(),
  sourceCredit: z.string(),
  cover: z.object({ heading: z.string(), table: TableSchema }).nullable(),
  notes: z.array(NoteDraftSchema),
});

export const VerifyPatchSchema = z.object({
  path: z.string(),
  problem: z.string(),
  fix: z.string(),
});

export const VerifyResultSchema = z.object({
  patches: z.array(VerifyPatchSchema),
  notes: z.array(NoteDraftSchema),
});

/** A lecture section without its MCQs (first half of a split generation). */
export const LectureContentDraftSchema = z.object(lectureCommon);

/** Quiz-only mode: objectives (for coverage, not shown), MCQs, and notes. */
export const QuizLectureDraftSchema = z.object({
  title: z.string(),
  shortTitle: z.string(),
  lecturer: z.string().nullable(),
  objectivesKind: z.enum(['objectives', 'coreTopics']),
  objectives: z.array(z.object({ objective: Rich })),
  mcqs: z.array(McqDraftSchema),
  notes: z.array(NoteDraftSchema),
});

/** Just the MCQs (second half of a split generation). */
export const McqListDraftSchema = z.object({ mcqs: z.array(McqDraftSchema) });

/** Adaptive practice: new MCQs for chosen objectives (`objectiveRef` = index into the request's targets). */
export const PracticeDraftSchema = z.object({ mcqs: z.array(McqDraftSchema), notes: z.array(NoteDraftSchema) });

/** Adaptive practice audit: a verdict per question, string patches, and notes. */
export const PracticeVerifySchema = z.object({
  reviews: z.array(
    z.object({
      index: z.number().int(),
      verdict: z.enum(['keep', 'fix', 'drop']),
      problem: z.string().nullable(),
    }),
  ),
  patches: z.array(VerifyPatchSchema),
  notes: z.array(NoteDraftSchema),
});
export type PracticeDraft = z.infer<typeof PracticeDraftSchema>;
export type PracticeVerify = z.infer<typeof PracticeVerifySchema>;

// ---------- Stored guide ----------

export const LETTERS = ['A', 'B', 'C', 'D'] as const;
export type Letter = (typeof LETTERS)[number];

export const McqSchema = z.object({
  stem: Rich,
  options: z.array(Rich).length(4),
  answer: z.enum(LETTERS),
  rationale: Rich,
  objectiveRef: z.number().int().nullable(),
  /** Stable question id (stem + correct option). Absent in older files: computed on load. */
  id: OptionalId,
});

/** A stored objective: the draft shape plus a stable id (absent in older files). */
export const StoredObjectiveSchema = ObjectiveSchema.extend({ id: OptionalId });

export const LectureSectionSchema = z.object({
  ...lectureCommon,
  objectives: z.array(StoredObjectiveSchema).min(1),
  sourceName: z.string().nullable().default(null),
  mcqs: z.array(McqSchema),
  notes: z.array(NoteSchema),
});

export const GuideSchema = z.object({
  title: z.string(),
  shortTitle: z.string(),
  subtitle: z.string(),
  sourceCredit: z.string(),
  courseLabel: z.string().nullable(),
  cover: z.object({ heading: z.string(), table: TableSchema }).nullable(),
  lectures: z.array(LectureSectionSchema).min(1),
  notes: z.array(NoteSchema).default([]),
  generatedAt: z.string(),
  config: GenerationConfigSchema,
  model: z.string(),
});

/** A saved .json download: one or more guides (perFile mode yields several). */
export const GuideBundleSchema = z.object({
  version: z.literal(1),
  guides: z.array(GuideSchema).min(1),
});

export type Table = z.infer<typeof TableSchema>;
export type Note = z.infer<typeof NoteSchema>;
export type NoteDraft = z.infer<typeof NoteDraftSchema>;
export type McqDraft = z.infer<typeof McqDraftSchema>;
export type LectureDraft = z.infer<typeof LectureDraftSchema>;
export type CombineDraft = z.infer<typeof CombineDraftSchema>;
export type VerifyPatch = z.infer<typeof VerifyPatchSchema>;
export type VerifyResult = z.infer<typeof VerifyResultSchema>;
export type LectureContentDraft = z.infer<typeof LectureContentDraftSchema>;
export type QuizLectureDraft = z.infer<typeof QuizLectureDraftSchema>;
export type Mcq = z.infer<typeof McqSchema>;
export type LectureSection = z.infer<typeof LectureSectionSchema>;
export type Guide = z.infer<typeof GuideSchema>;
export type GuideBundle = z.infer<typeof GuideBundleSchema>;

/**
 * Mock fixture format (tests/mock-guides/*.json): what the pipeline would have
 * produced before post-processing. The mock LLM adapter serves these.
 */
export const MockGuideFixtureSchema = z.object({
  title: z.string(),
  shortTitle: z.string(),
  subtitle: z.string(),
  sourceCredit: z.string(),
  courseLabel: z.string().nullable(),
  cover: z.object({ heading: z.string(), table: TableSchema }).nullable(),
  lectures: z.array(LectureDraftSchema).min(1),
});
export type MockGuideFixture = z.infer<typeof MockGuideFixtureSchema>;
