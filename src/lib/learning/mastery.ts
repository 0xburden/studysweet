import { contentTokens, jaccard } from '../ids';
import type { TrackedObjective } from '../objectives';
import type { Attempt, History, Session } from './history';

/**
 * Deterministic knowledge estimate per objective. No AI is involved: the
 * same history always gives the same result.
 *
 * - Evidence: each answer is weighted. A question answered for the first time
 *   (independent evidence) weighs 1; a repeat (retry, re-run) weighs 0.25, so
 *   memorizing a seen answer barely moves the estimate.
 * - Recency: answers from older sessions on that objective count less
 *   (×0.7 per session back, floor 0.3), so improvement and forgetting show.
 * - Accuracy is smoothed toward 50% (one imaginary right and one wrong
 *   answer), so one result can't swing it to 0% or 100%.
 */
export const WEIGHT_REPEAT = 0.25;
export const SESSION_DECAY = 0.7;
export const MIN_RECENCY = 0.3;
/** Independent questions needed before an objective can count as demonstrated / weak. */
export const MIN_FOR_DEMONSTRATED = 3;
export const MIN_FOR_WEAK = 2;
export const DEMONSTRATED_AT = 0.7;
export const REINFORCE_BELOW = 0.6;
export const RETENTION_BASE_DAYS = 7;
const DAY = 24 * 60 * 60 * 1000;

export type ObjectiveStatus = 'unassessed' | 'insufficient' | 'reinforce' | 'demonstrated' | 'retention';

export const STATUS_LABEL: Record<ObjectiveStatus, string> = {
  unassessed: 'Not assessed yet',
  insufficient: 'Not enough evidence',
  reinforce: 'Needs reinforcement',
  demonstrated: 'Understanding shown',
  retention: 'Due for a retention check',
};

export type ObjectiveStats = {
  id: string;
  status: ObjectiveStatus;
  /** Smoothed, weighted accuracy (0–1); 0.5 when unassessed. */
  estimate: number;
  /** Distinct questions answered for the first time (independent evidence). */
  independent: number;
  independentCorrect: number;
  repeats: number;
  repeatCorrect: number;
  /** Wrong first-time answers, overall and in the last two sessions on this objective (incl. repeats). */
  misses: number;
  recentMisses: number;
  lastAssessedAt: number | null;
  reviewedAt: number | null;
  /** Higher = review/practice sooner. 0 for demonstrated objectives. */
  priority: number;
};

function bySession(attempts: Attempt[]): Map<string, Attempt[]> {
  const m = new Map<string, Attempt[]>();
  for (const a of attempts) {
    const list = m.get(a.s) ?? [];
    list.push(a);
    m.set(a.s, list);
  }
  return m;
}

export function indexAttempts(history: History): Map<string, Attempt[]> {
  const m = new Map<string, Attempt[]>();
  for (const a of history.attempts) {
    if (!a.o) continue;
    const list = m.get(a.o) ?? [];
    list.push(a);
    m.set(a.o, list);
  }
  return m;
}

export function objectiveStats(
  id: string,
  attempts: Attempt[],
  ctx: { now: number; reviewedAt?: number | null; sessions?: Map<string, Session> },
): ObjectiveStats {
  const base = {
    id,
    reviewedAt: ctx.reviewedAt ?? null,
    independent: 0,
    independentCorrect: 0,
    repeats: 0,
    repeatCorrect: 0,
    misses: 0,
    recentMisses: 0,
  };
  if (attempts.length === 0) {
    return { ...base, status: 'unassessed', estimate: 0.5, lastAssessedAt: null, priority: priorityOf('unassessed', 0.5, base, null, ctx.now) };
  }
  const sessions = [...bySession(attempts).entries()]
    .map(([sid, xs]) => ({ sid, at: Math.max(...xs.map((x) => x.at)), xs }))
    .sort((a, b) => b.at - a.at || (a.sid < b.sid ? 1 : -1));
  let n = 0;
  let c = 0;
  const s = { ...base };
  sessions.forEach((sess, rank) => {
    const recency = Math.max(MIN_RECENCY, SESSION_DECAY ** rank);
    for (const x of sess.xs) {
      const w = recency * (x.fresh ? 1 : WEIGHT_REPEAT);
      n += w;
      if (x.ok) c += w;
      if (x.fresh) {
        s.independent++;
        if (x.ok) s.independentCorrect++;
        else s.misses++;
      } else {
        s.repeats++;
        if (x.ok) s.repeatCorrect++;
      }
      if (rank < 2 && !x.ok) s.recentMisses++;
    }
  });
  const estimate = (c + 1) / (n + 2);
  const lastAssessedAt = sessions[0].at;
  // Retention is measured from the last *new* question: re-answering memorized ones doesn't reset the clock.
  const freshTimes = attempts.filter((a) => a.fresh).map((a) => a.at);
  const lastFreshAt = freshTimes.length ? Math.max(...freshTimes) : lastAssessedAt;

  let status: ObjectiveStatus;
  if (s.independent < MIN_FOR_WEAK) status = 'insufficient';
  else if (estimate < REINFORCE_BELOW) status = 'reinforce';
  else if (s.independent >= MIN_FOR_DEMONSTRATED && estimate >= DEMONSTRATED_AT) {
    status = ctx.now - lastFreshAt >= retentionIntervalMs(sessions.map((x) => x.sid), attempts, ctx.sessions) ? 'retention' : 'demonstrated';
  } else status = 'insufficient';

  return { ...s, status, estimate, lastAssessedAt, priority: priorityOf(status, estimate, s, lastAssessedAt, ctx.now) };
}

/**
 * Spacing: 7 days after understanding is first shown, doubling (to 8 weeks)
 * for each retention assessment on this objective answered fully correctly.
 */
function retentionIntervalMs(sessionIds: string[], attempts: Attempt[], sessions?: Map<string, Session>): number {
  let passes = 0;
  if (sessions) {
    for (const sid of sessionIds) {
      if (sessions.get(sid)?.mode !== 'retention') continue;
      const xs = attempts.filter((a) => a.s === sid && a.fresh);
      if (xs.length > 0 && xs.every((a) => a.ok)) passes++;
    }
  }
  return RETENTION_BASE_DAYS * 2 ** Math.min(3, passes) * DAY;
}

/**
 * Review priority. Repeated mistakes keep an objective near the top until
 * enough fresh answers confirm it has recovered, ahead of objectives that
 * simply haven't been asked much yet.
 */
function priorityOf(
  status: ObjectiveStatus,
  estimate: number,
  m: { misses: number; recentMisses: number },
  lastAt: number | null,
  now: number,
): number {
  const ageDays = lastAt === null ? 0 : Math.min(60, (now - lastAt) / DAY);
  switch (status) {
    case 'reinforce':
      return 3 + (1 - estimate) * 2 + Math.min(3, m.recentMisses) * 0.3;
    case 'insufficient':
      return 2 + (1 - estimate) + Math.min(3, Math.max(0, m.misses - 1)) * 0.4;
    case 'unassessed':
      return 1.5;
    case 'retention':
      return 1 + ageDays / 100;
    case 'demonstrated':
      return 0;
  }
}

/**
 * Objectives the learner has tracked before under a slightly different id
 * (e.g. a regenerated guide whose objective wording or lecture title changed
 * a little). Maps a current id to an existing history id when exactly one
 * clear match exists, so progress carries over to new material.
 */
export function resolveAliases(history: History, objectives: TrackedObjective[]): Map<string, string> {
  const out = new Map<string, string>();
  const current = new Set(objectives.map((o) => o.id));
  const known = Object.entries(history.objectives).filter(([id]) => !current.has(id));
  if (known.length === 0) return out;
  const prepared = known.map(([id, m]) => ({ id, text: contentTokens(m.text), lecture: contentTokens(m.lecture) }));
  const claimed = new Set<string>();
  for (const o of objectives) {
    if (history.objectives[o.id]) continue;
    const text = contentTokens(o.text);
    if (text.size < 2) continue; // "Objective 3" placeholders and one-word labels are too weak to match
    const lecture = contentTokens(o.lectureTitle);
    const matches = prepared
      .map((k) => ({ id: k.id, sim: jaccard(text, k.text), lec: jaccard(lecture, k.lecture) }))
      .filter((m) => m.sim >= 0.8 && m.lec >= 0.5)
      .sort((a, b) => b.sim - a.sim || b.lec - a.lec);
    if (matches.length === 0) continue;
    if (matches.length > 1 && matches[1].sim === matches[0].sim) continue; // ambiguous: don't guess
    if (claimed.has(matches[0].id)) continue;
    claimed.add(matches[0].id);
    out.set(o.id, matches[0].id);
  }
  return out;
}

export type ProfileRow = TrackedObjective & { stats: ObjectiveStats; historyId: string };

/** Stats for every objective of a source, in source order. */
export function profileFor(history: History, objectives: TrackedObjective[], now: number): ProfileRow[] {
  const aliases = resolveAliases(history, objectives);
  const idx = indexAttempts(history);
  const sessions = new Map(history.sessions.map((s) => [s.id, s]));
  return objectives.map((o) => {
    const historyId = aliases.get(o.id) ?? o.id;
    return {
      ...o,
      historyId,
      stats: objectiveStats(historyId, idx.get(historyId) ?? [], { now, reviewedAt: history.objectives[historyId]?.reviewedAt ?? null, sessions }),
    };
  });
}

/** Review priorities: weakest first; demonstrated objectives are left out. */
export function reviewPriorities(rows: ProfileRow[]): ProfileRow[] {
  return rows
    .filter((r) => r.stats.priority > 0 && r.stats.status !== 'unassessed')
    .sort((a, b) => b.stats.priority - a.stats.priority || (a.stats.lastAssessedAt ?? 0) - (b.stats.lastAssessedAt ?? 0) || a.id.localeCompare(b.id));
}

export function statusCounts(rows: ProfileRow[]): Record<ObjectiveStatus, number> {
  const out: Record<ObjectiveStatus, number> = { unassessed: 0, insufficient: 0, reinforce: 0, demonstrated: 0, retention: 0 };
  for (const r of rows) out[r.stats.status]++;
  return out;
}

export type SessionPoint = Session & { pct: number; freshPct: number | null };

/** Assessments that touched these objectives, oldest first (progress over time). */
export function sessionsFor(history: History, objectiveIds: Set<string>): SessionPoint[] {
  const touching = new Set(history.attempts.filter((a) => a.o && objectiveIds.has(a.o)).map((a) => a.s));
  return history.sessions
    .filter((s) => touching.has(s.id))
    .map((s) => ({
      ...s,
      pct: s.total ? s.correct / s.total : 0,
      freshPct: s.fresh ? s.freshCorrect / s.fresh : null,
    }));
}
