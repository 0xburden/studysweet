
const HOUR = 60 * 60 * 1000;

type State = { hits: Map<string, number[]> };
const g = globalThis as unknown as { __studysweetRate?: State };
const state: State = (g.__studysweetRate ??= { hits: new Map() });

function recent(key: string, windowMs: number, now: number): number[] {
  const list = (state.hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (list.length) state.hits.set(key, list);
  else state.hits.delete(key);
  return list;
}

/** Sliding-window limiter. `peek` does not record a hit. */
export function rateCheck(key: string, limit: number, opts: { windowMs?: number; now?: number } = {}) {
  const windowMs = opts.windowMs ?? HOUR;
  const now = opts.now ?? Date.now();
  const list = recent(key, windowMs, now);
  const remaining = Math.max(0, limit - list.length);
  const retryAfterMs = list.length >= limit ? windowMs - (now - list[0]) : 0;
  return { allowed: list.length < limit, remaining, retryAfterMs };
}

export function rateHit(key: string, now = Date.now()) {
  const list = state.hits.get(key) ?? [];
  list.push(now);
  state.hits.set(key, list);
}

export function resetRateLimits() {
  state.hits.clear();
}
