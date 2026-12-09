import { env } from '../env';
import type { LlmUsage } from '../llm/adapter';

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

type Prices = { input: number; output: number; cachedInput: number; cacheWrite: number };

export function prices(model?: string): Prices {
  const e = env();
  const isVerify = !!model && !!e.LLM_VERIFY_MODEL && model === e.LLM_VERIFY_MODEL && model !== e.LLM_MODEL;
  const input = (isVerify ? e.PRICE_VERIFY_INPUT_PER_MTOK : undefined) ?? e.PRICE_INPUT_PER_MTOK ?? 0;
  const output = (isVerify ? e.PRICE_VERIFY_OUTPUT_PER_MTOK : undefined) ?? e.PRICE_OUTPUT_PER_MTOK ?? 0;
  return {
    input,
    output,
    cachedInput: e.PRICE_CACHED_INPUT_PER_MTOK ?? input * 0.1,
    // Anthropic: 5-minute cache writes cost 1.25× input, 1-hour writes 2×.
    cacheWrite: e.PRICE_CACHE_WRITE_PER_MTOK ?? input * (e.ANTHROPIC_PROMPT_CACHE === '1h' ? 2 : 1.25),
  };
}

export function costOf(u: LlmUsage): number {
  const p = prices(u.model);
  const cached = Math.min(u.cachedInputTokens ?? 0, u.inputTokens);
  const written = Math.min(u.cacheWriteTokens ?? 0, u.inputTokens - cached);
  const plain = u.inputTokens - cached - written;
  return (plain * p.input + cached * p.cachedInput + written * p.cacheWrite + u.outputTokens * p.output) / 1_000_000;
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
  const p = prices();
  const inputTokens = opts.pages * 4600 * (opts.verify ? 1.4 : 1);
  const outputTokens = opts.lectures * opts.maxOutputTokens * 0.6;
  return (inputTokens * p.input + outputTokens * p.output) / 1_000_000;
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
