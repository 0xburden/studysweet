import { z } from 'zod';
import { ID_RE, LETTERS } from '../guide-schema';

/**
 * Learning history: the learner's progress, kept in the browser only
 * (localStorage) and exportable as a .progress.json file. It stores the
 * minimum needed to measure progress: objective labels, the text of
 * questions already seen (so new ones can differ), each answer's
 * right/wrong, session summaries, and AI-written practice questions. It
 * never stores source PDFs or guide content.
 */
export const HISTORY_KIND = 'studysweet-progress';
export const HISTORY_VERSION = 1;

/** Caps keep the store well under localStorage's ~5 MB; the oldest entries go first. */
export const LIMITS = { objectives: 3000, questions: 4000, attempts: 8000, sessions: 600, bank: 600, stem: 300, answer: 200 } as const;

export const ASSESSMENT_MODES = ['comprehensive', 'targeted', 'retry', 'retention'] as const;
export type AssessmentMode = (typeof ASSESSMENT_MODES)[number];

const Id = z.string().regex(ID_RE);
const SessionId = z.string().regex(/^s_[0-9a-z]{4,32}$/);
const Time = z.number().int().nonnegative().max(8.64e15);
const Count = z.number().int().nonnegative().max(1e6);

const ObjectiveMetaSchema = z.object({
  text: z.string().max(1000),
  lecture: z.string().max(300),
  /** Last time the learner opened this objective's review material. */
  reviewedAt: Time.nullable().default(null),
});

const QuestionMetaSchema = z.object({
  o: Id.nullable(),
  /** Truncated stem and correct-option text: only used to avoid repeating the question. */
  stem: z.string().max(1000),
  answer: z.string().max(1000).default(''),
  firstAt: Time,
  lastAt: Time,
  seen: Count,
  lastCorrect: z.boolean(),
});

const AttemptSchema = z.object({
  q: Id,
  o: Id.nullable(),
  s: SessionId,
  at: Time,
  ok: z.boolean(),
  /** First time this learner saw the question: independent evidence. Repeats weigh much less. */
  fresh: z.boolean(),
});

const SessionSchema = z.object({
  id: SessionId,
  at: Time,
  mode: z.enum(ASSESSMENT_MODES),
  title: z.string().max(300),
  total: Count,
  correct: Count,
  fresh: Count,
  freshCorrect: Count,
});

/** An AI-written practice question (kept so unseen ones can be used in later assessments). */
export const BankQuestionSchema = z.object({
  id: Id,
  o: Id,
  lecture: z.string().max(300),
  stem: z.string().max(2000),
  options: z.array(z.string().max(1000)).length(4),
  answer: z.enum(LETTERS),
  rationale: z.string().max(2000),
  createdAt: Time,
});

const capKeys = (max: number) => (r: Record<string, unknown>) => Object.keys(r).length <= max;

export const HistorySchema = z.object({
  kind: z.literal(HISTORY_KIND),
  version: z.literal(HISTORY_VERSION),
  updatedAt: Time,
  objectives: z.record(Id, ObjectiveMetaSchema).refine(capKeys(LIMITS.objectives), 'too many objectives'),
  questions: z.record(Id, QuestionMetaSchema).refine(capKeys(LIMITS.questions), 'too many questions'),
  attempts: z.array(AttemptSchema).max(LIMITS.attempts),
  sessions: z.array(SessionSchema).max(LIMITS.sessions),
  bank: z.array(BankQuestionSchema).max(LIMITS.bank),
});

export type History = z.infer<typeof HistorySchema>;
export type Attempt = z.infer<typeof AttemptSchema>;
export type Session = z.infer<typeof SessionSchema>;
export type BankQuestion = z.infer<typeof BankQuestionSchema>;

export function emptyHistory(now = 0): History {
  return { kind: HISTORY_KIND, version: HISTORY_VERSION, updatedAt: now, objectives: {}, questions: {}, attempts: [], sessions: [], bank: [] };
}

/**
 * Parse stored or imported history (untrusted). Future versions add a
 * migration step here; newer files than this app understands are refused
 * rather than misread.
 */
export function parseHistory(json: unknown): History {
  if (!json || typeof json !== 'object' || (json as { kind?: unknown }).kind !== HISTORY_KIND) {
    throw new Error('That file is not a StudySweet progress file.');
  }
  const version = (json as { version?: unknown }).version;
  if (typeof version === 'number' && version > HISTORY_VERSION) {
    throw new Error('That progress file is from a newer version of StudySweet.');
  }
  const parsed = HistorySchema.safeParse(json);
  if (!parsed.success) throw new Error('That progress file is damaged or too large to import.');
  return normalize(parsed.data);
}

export const newSessionId = (rand: () => number = Math.random) =>
  `s_${Date.now().toString(36)}${Math.floor(rand() * 36 ** 6).toString(36).padStart(6, '0')}`;

export type AnsweredItem = {
  qid: string;
  objectiveId: string | null;
  /** Objective label + lecture title, so progress is readable without the guide. */
  objectiveText: string | null;
  lecture: string;
  stem: string;
  correctText: string;
  ok: boolean;
};

/**
 * Record a finished assessment. A question counts as fresh (independent
 * evidence) only the first time this learner ever answers it; retries and
 * re-runs of the same questions are recorded as repeats.
 */
export function recordSession(
  history: History,
  s: { id: string; at: number; mode: AssessmentMode; title: string; items: AnsweredItem[] },
): History {
  const h = structuredClone(history);
  const inSession = new Set<string>();
  // Question metadata can be evicted; the attempt log is a second record of "seen before".
  const attempted = new Set(h.attempts.map((a) => a.q));
  let correct = 0;
  let fresh = 0;
  let freshCorrect = 0;
  let total = 0;
  for (const it of s.items) {
    if (inSession.has(it.qid)) continue; // one answer per question per session
    inSession.add(it.qid);
    total++;
    const prior = h.questions[it.qid];
    const isFresh = !prior && !attempted.has(it.qid);
    h.questions[it.qid] = {
      o: it.objectiveId,
      stem: it.stem.slice(0, LIMITS.stem),
      answer: it.correctText.slice(0, LIMITS.answer),
      firstAt: prior?.firstAt ?? s.at,
      lastAt: s.at,
      seen: (prior?.seen ?? 0) + 1,
      lastCorrect: it.ok,
    };
    if (it.objectiveId && !h.objectives[it.objectiveId]) {
      h.objectives[it.objectiveId] = { text: (it.objectiveText ?? '').slice(0, 1000), lecture: it.lecture.slice(0, 300), reviewedAt: null };
    }
    h.attempts.push({ q: it.qid, o: it.objectiveId, s: s.id, at: s.at, ok: it.ok, fresh: isFresh });
    if (it.ok) correct++;
    if (isFresh) {
      fresh++;
      if (it.ok) freshCorrect++;
    }
  }
  if (total === 0) return history;
  h.sessions.push({ id: s.id, at: s.at, mode: s.mode, title: s.title.slice(0, 300), total, correct, fresh, freshCorrect });
  h.updatedAt = s.at;
  return enforceLimits(h);
}

export function markReviewed(history: History, objective: { id: string; text: string; lecture: string }, at: number): History {
  const h = structuredClone(history);
  const meta = h.objectives[objective.id] ?? { text: objective.text.slice(0, 1000), lecture: objective.lecture.slice(0, 300), reviewedAt: null };
  h.objectives[objective.id] = { ...meta, reviewedAt: at };
  h.updatedAt = at;
  return enforceLimits(h);
}

/** Store AI-written questions. Untrusted: each is clamped to the schema's limits, and dropped if still invalid. */
export function addToBank(history: History, questions: BankQuestion[], at: number): History {
  const h = structuredClone(history);
  const have = new Set(h.bank.map((b) => b.id));
  for (const raw of questions) {
    const q = BankQuestionSchema.safeParse({
      ...raw,
      lecture: String(raw.lecture ?? '').slice(0, 300),
      stem: String(raw.stem ?? '').slice(0, 2000),
      options: Array.isArray(raw.options) ? raw.options.map((o) => String(o).slice(0, 1000)) : raw.options,
      rationale: String(raw.rationale ?? '').slice(0, 2000),
    });
    if (q.success && !have.has(q.data.id)) {
      have.add(q.data.id);
      h.bank.push(q.data);
    }
  }
  h.updatedAt = at;
  return enforceLimits(h);
}

/** Forget everything about these objectives (e.g. "reset progress for this guide"). */
export function resetObjectives(history: History, objectiveIds: Iterable<string>, at: number): History {
  const drop = new Set(objectiveIds);
  const h = structuredClone(history);
  for (const id of drop) delete h.objectives[id];
  for (const [qid, q] of Object.entries(h.questions)) if (q.o && drop.has(q.o)) delete h.questions[qid];
  h.attempts = h.attempts.filter((a) => !(a.o && drop.has(a.o)));
  h.bank = h.bank.filter((b) => !drop.has(b.o));
  h.updatedAt = at;
  return recountSessions(h);
}

/** Merge an imported history into the current one (union; nothing is double-counted). */
export function mergeHistory(a: History, b: History): History {
  const h = structuredClone(a);
  for (const [id, m] of Object.entries(b.objectives)) {
    const cur = h.objectives[id];
    h.objectives[id] = cur ? { ...cur, reviewedAt: maxNullable(cur.reviewedAt, m.reviewedAt) } : m;
  }
  for (const [id, q] of Object.entries(b.questions)) {
    const cur = h.questions[id];
    h.questions[id] = !cur
      ? q
      : { ...(q.lastAt > cur.lastAt ? q : cur), firstAt: Math.min(cur.firstAt, q.firstAt), seen: Math.max(cur.seen, q.seen) };
  }
  const attemptKey = (x: Attempt) => `${x.s}|${x.q}`;
  const haveAttempts = new Set(h.attempts.map(attemptKey));
  for (const x of b.attempts) if (!haveAttempts.has(attemptKey(x))) h.attempts.push(x);
  const haveSessions = new Set(h.sessions.map((s) => s.id));
  for (const s of b.sessions) if (!haveSessions.has(s.id)) h.sessions.push(s);
  const haveBank = new Set(h.bank.map((q) => q.id));
  for (const q of b.bank) if (!haveBank.has(q.id)) h.bank.push(q);
  h.updatedAt = Math.max(a.updatedAt, b.updatedAt);
  return enforceLimits(recountSessions(normalize(h)));
}

const maxNullable = (x: number | null, y: number | null) => (x === null ? y : y === null ? x : Math.max(x, y));

/**
 * Sort by time and make sure at most the earliest attempt at each question
 * is fresh. Flags are only ever cleared, never set: a repeat stays a repeat
 * even after older attempts are trimmed. Keeps merged or edited files honest.
 */
function normalize(h: History): History {
  h.attempts.sort((x, y) => x.at - y.at || (x.s < y.s ? -1 : x.s > y.s ? 1 : 0));
  const first = new Set<string>();
  for (const x of h.attempts) {
    if (first.has(x.q)) x.fresh = false;
    first.add(x.q);
  }
  h.sessions.sort((x, y) => x.at - y.at);
  return h;
}

/** Session totals from the attempts that remain (after a reset or merge). Empty sessions are dropped. */
function recountSessions(h: History): History {
  const by = new Map<string, Attempt[]>();
  for (const x of h.attempts) {
    const list = by.get(x.s) ?? [];
    list.push(x);
    by.set(x.s, list);
  }
  h.sessions = h.sessions
    .filter((s) => by.has(s.id))
    .map((s) => {
      const xs = by.get(s.id)!;
      return {
        ...s,
        total: xs.length,
        correct: xs.filter((x) => x.ok).length,
        fresh: xs.filter((x) => x.fresh).length,
        freshCorrect: xs.filter((x) => x.fresh && x.ok).length,
      };
    });
  return h;
}

/** Drop the oldest entries past the caps. Unseen bank questions outlive answered ones. */
export function enforceLimits(h: History): History {
  if (h.attempts.length > LIMITS.attempts) h.attempts = h.attempts.slice(h.attempts.length - LIMITS.attempts);
  if (h.sessions.length > LIMITS.sessions) h.sessions = h.sessions.slice(h.sessions.length - LIMITS.sessions);
  const qids = Object.keys(h.questions);
  if (qids.length > LIMITS.questions) {
    qids.sort((x, y) => h.questions[x].lastAt - h.questions[y].lastAt);
    for (const id of qids.slice(0, qids.length - LIMITS.questions)) delete h.questions[id];
  }
  if (h.bank.length > LIMITS.bank) {
    const ranked = [...h.bank].sort((x, y) => Number(!!h.questions[y.id]) - Number(!!h.questions[x.id]) || x.createdAt - y.createdAt);
    const drop = new Set(ranked.slice(0, h.bank.length - LIMITS.bank).map((q) => q.id));
    h.bank = h.bank.filter((q) => !drop.has(q.id));
  }
  const oids = Object.keys(h.objectives);
  if (oids.length > LIMITS.objectives) {
    // Least recently used objectives go first, with everything recorded about them.
    const lastUsed = new Map<string, number>();
    for (const x of h.attempts) if (x.o) lastUsed.set(x.o, Math.max(lastUsed.get(x.o) ?? 0, x.at));
    const rank = (id: string) => Math.max(lastUsed.get(id) ?? 0, h.objectives[id].reviewedAt ?? 0);
    oids.sort((a, b) => rank(a) - rank(b));
    const drop = new Set(oids.slice(0, oids.length - LIMITS.objectives));
    for (const id of drop) delete h.objectives[id];
    h.attempts = h.attempts.filter((x) => !(x.o && drop.has(x.o)));
    for (const [qid, q] of Object.entries(h.questions)) if (q.o && drop.has(q.o)) delete h.questions[qid];
    h.bank = h.bank.filter((b) => !drop.has(b.o));
  }
  return h;
}
