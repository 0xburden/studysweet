import { env } from '../env';
import type { LlmUsage } from '../llm/adapter';
import { pricesFor, rateAt } from '../pricing';

type State = { day: string; spentUsd: number; reserved: Map<string, number> };
const g = globalThis as unknown as { __studysweetSpend?: State };
const utcDay = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);
const state: State = (g.__studysweetSpend ??= { day: utcDay(), spentUsd: 0, reserved: new Map() });

function roll() {
  const d = utcDay();
  if (state.day !== d) {
    state.day = d;
    state.spentUsd = 0;
  }
}

export function spentToday(): number {
  roll();
  return state.spentUsd;
}

/** Estimated cost of accepted-but-unfinished jobs. */
export function reservedUsd(): number {
  let total = 0;
  for (const v of state.reserved.values()) total += v;
  return total;
}

/** Budget left for new jobs: cap − spent − reservations held by queued/running jobs. */
export function spendRemaining(): number {
  return Math.max(0, env().DAILY_SPEND_CAP_USD - spentToday() - reservedUsd());
}

/** Hold `usd` of today's budget for a job until it finishes. */
export function reserveSpend(jobId: string, usd: number) {
  state.reserved.set(jobId, usd);
}

/** Shrink a job's reservation as it spends, so it isn't double-counted. */
function consumeReservation(jobId: string, usd: number) {
  const r = state.reserved.get(jobId);
  if (r !== undefined) state.reserved.set(jobId, Math.max(0, r - usd));
}

export function releaseSpend(jobId: string) {
  state.reserved.delete(jobId);
}

/** Cost of one call, using the tier for its input size. */
export function costOf(u: LlmUsage): number {
  const p = pricesFor(u.model);
  const n = u.inputTokens;
  const cached = Math.min(u.cachedInputTokens ?? 0, n);
  const written = Math.min(u.cacheWriteTokens ?? 0, n - cached);
  const plain = n - cached - written;
  return (
    plain * rateAt(p.input, n) +
    cached * rateAt(p.cacheRead, n) +
    written * rateAt(p.cacheWrite, n) +
    u.outputTokens * rateAt(p.output, n)
  );
}

/** Record actual spend for today (and draw down the job's reservation). */
export function recordSpend(usd: number, jobId?: string) {
  roll();
  state.spentUsd += usd;
  if (jobId) consumeReservation(jobId, usd);
}

/**
 * Pre-flight estimate (USD):
 * pages × 4,600 input tokens × (verify ? 1.4 : 1) + lectures × maxOutputTokens × 0.6 output tokens.
 */
export function estimateCost(opts: { pages: number; lectures: number; verify: boolean; maxOutputTokens: number }) {
  const p = pricesFor();
  const inputTokens = opts.pages * 4600 * (opts.verify ? 1.4 : 1);
  const outputTokens = opts.lectures * opts.maxOutputTokens * 0.6;
  // Tiered prices depend on request size: use a typical per-call size.
  const perCall = Math.min(opts.pages / Math.max(1, opts.lectures), 100) * 4600;
  return inputTokens * rateAt(p.input, perCall) + outputTokens * rateAt(p.output, perCall);
}

/** Estimate (USD) for a text-only request of known size (practice sets). */
export function estimateTokensCost(opts: { inputTokens: number; outputTokens: number }) {
  const p = pricesFor();
  return opts.inputTokens * rateAt(p.input, opts.inputTokens) + opts.outputTokens * rateAt(p.output, opts.inputTokens);
}

export class SpendCapError extends Error {
  constructor(message = 'The daily spending limit for this service was reached. Try again tomorrow (UTC).') {
    super(message);
    this.name = 'SpendCapError';
  }
}

/** Throws once actual spend reaches the cap (reservations don't count: this job's own budget is in them). */
export function assertUnderCap() {
  if (spentToday() >= env().DAILY_SPEND_CAP_USD) throw new SpendCapError();
}
