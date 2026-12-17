import type { QuizItem } from '../quiz';
import type { History } from './history';
import type { ObjectiveStatus, ProfileRow } from './mastery';

/**
 * Deterministic question selection for each assessment mode. Questions the
 * learner has never answered are preferred everywhere; targeted and
 * retention assessments use *only* unseen questions, and ask the server to
 * write new ones for the shortfall.
 */

/** Most questions one practice request may ask the server to write. */
export const MAX_GENERATE = 12;
/** Share of a targeted assessment kept on strong objectives, to catch forgetting. */
export const MAINTENANCE_SHARE = 0.15;
const QUOTA: Partial<Record<ObjectiveStatus, number>> = { reinforce: 3, insufficient: 2, unassessed: 2 };
const MAX_PER_OBJECTIVE = 5;

const seen = (h: History, it: QuizItem) => h.questions[it.qid];

/** Unseen first (source order), then seen ones least-recently answered first. */
function freshnessOrder(h: History, items: QuizItem[]): QuizItem[] {
  return items
    .map((it, i) => ({ it, i, q: seen(h, it) }))
    .sort((a, b) => {
      if (!a.q !== !b.q) return a.q ? 1 : -1;
      if (a.q && b.q && a.q.lastAt !== b.q.lastAt) return a.q.lastAt - b.q.lastAt;
      return a.i - b.i;
    })
    .map((x) => x.it);
}

/**
 * Comprehensive: representative coverage. Round-robin across objectives (and
 * untagged questions per lecture) so every objective is sampled: first over
 * questions the learner has never answered, then, only if more are needed,
 * over seen ones (least recently answered first).
 */
export function selectComprehensive(pool: QuizItem[], history: History, count: number): QuizItem[] {
  const order = [...pool].sort(
    (a, b) => a.lectureIndex - b.lectureIndex || (a.objective?.index ?? 1e6) - (b.objective?.index ?? 1e6),
  );
  const out: QuizItem[] = [];
  const used = new Set<string>();
  const roundRobin = (items: QuizItem[]) => {
    const buckets = new Map<string, QuizItem[]>();
    for (const it of items) {
      const k = it.objectiveId ?? `lecture:${it.lectureIndex}`;
      const list = buckets.get(k) ?? [];
      list.push(it);
      buckets.set(k, list);
    }
    const queues = [...buckets.values()];
    while (out.length < count && queues.some((q) => q.length > 0)) {
      for (const q of queues) {
        while (out.length < count && q.length > 0) {
          const it = q.shift()!;
          if (used.has(it.qid)) continue; // the same question can't appear twice
          used.add(it.qid);
          out.push(it);
          break;
        }
      }
    }
  };
  roundRobin(order.filter((it) => !seen(history, it)));
  roundRobin(freshnessOrder(history, order.filter((it) => seen(history, it))));
  return out;
}

/** Retry missed: questions whose latest answer was wrong. Recorded as repeats (low evidential weight). */
export function selectRetryMissed(pool: QuizItem[], history: History): QuizItem[] {
  const used = new Set<string>();
  return pool.filter((it) => {
    if (used.has(it.qid) || seen(history, it)?.lastCorrect !== false) return false;
    used.add(it.qid);
    return true;
  });
}

export type Allocation = { row: ProfileRow; count: number };
export type Plan = {
  /** Unseen questions already available. */
  items: QuizItem[];
  /** Questions still needed, per objective: these get written by /api/practice. */
  generate: Allocation[];
  /** Every objective the assessment covers (with its share). */
  allocations: Allocation[];
};

function fill(pool: QuizItem[], history: History, allocations: Allocation[]): Plan {
  const used = new Set<string>();
  const items: QuizItem[] = [];
  const generate: Allocation[] = [];
  for (const a of allocations) {
    const unseen = pool.filter((it) => it.objectiveId === a.row.historyId && !seen(history, it) && !used.has(it.qid));
    const take = unseen.slice(0, a.count);
    for (const it of take) used.add(it.qid);
    items.push(...take);
    if (take.length < a.count) generate.push({ row: a.row, count: a.count - take.length });
  }
  // Keep requests proportionate: trim the lowest-priority (last) allocations first.
  let excess = generate.reduce((n, g) => n + g.count, 0) - MAX_GENERATE;
  for (let i = generate.length - 1; i >= 0 && excess > 0; i--) {
    const cut = Math.min(excess, generate[i].count);
    generate[i].count -= cut;
    excess -= cut;
  }
  return { items, generate: generate.filter((g) => g.count > 0), allocations };
}

const byPriority = (a: ProfileRow, b: ProfileRow) =>
  b.stats.priority - a.stats.priority ||
  (a.stats.lastAssessedAt ?? 0) - (b.stats.lastAssessedAt ?? 0) ||
  a.lectureIndex - b.lectureIndex ||
  a.index - b.index;

const byRetentionNeed = (a: ProfileRow, b: ProfileRow) =>
  Number(b.stats.status === 'retention') - Number(a.stats.status === 'retention') ||
  (a.stats.lastAssessedAt ?? 0) - (b.stats.lastAssessedAt ?? 0) ||
  a.lectureIndex - b.lectureIndex ||
  a.index - b.index;

/**
 * Targeted: weak objectives first (repeated mistakes, low estimate), then
 * objectives with too little evidence, then unassessed ones, plus a small
 * share of strong objectives to detect forgetting.
 */
export function planTargeted(pool: QuizItem[], rows: ProfileRow[], history: History, count = 10): Plan {
  const weak = rows.filter((r) => QUOTA[r.stats.status] !== undefined).sort(byPriority);
  if (weak.length === 0) return { items: [], generate: [], allocations: [] };
  const strong = rows.filter((r) => r.stats.status === 'demonstrated' || r.stats.status === 'retention').sort(byRetentionNeed);
  const maintenance = strong.length > 0 && count >= 6 ? Math.max(1, Math.round(count * MAINTENANCE_SHARE)) : 0;
  let remaining = count - maintenance;
  const allocations: Allocation[] = [];
  for (const row of weak) {
    if (remaining <= 0) break;
    const n = Math.min(QUOTA[row.stats.status]!, remaining);
    allocations.push({ row, count: n });
    remaining -= n;
  }
  // Spare slots go to the weakest objectives first.
  for (let grew = true; remaining > 0 && grew; ) {
    grew = false;
    for (const a of allocations) {
      if (remaining > 0 && a.count < MAX_PER_OBJECTIVE) {
        a.count++;
        remaining--;
        grew = true;
      }
    }
  }
  for (const row of strong.slice(0, maintenance)) allocations.push({ row, count: 1 });
  return fill(pool, history, allocations);
}

/** Retention: fresh questions on objectives where understanding was shown, longest-unchecked first. */
export function planRetention(pool: QuizItem[], rows: ProfileRow[], history: History, count = 8): Plan {
  const strong = rows.filter((r) => r.stats.status === 'demonstrated' || r.stats.status === 'retention').sort(byRetentionNeed);
  const allocations: Allocation[] = [];
  let remaining = count;
  for (const row of strong) {
    if (remaining <= 0) break;
    const n = Math.min(2, remaining);
    allocations.push({ row, count: n });
    remaining -= n;
  }
  return fill(pool, history, allocations);
}
