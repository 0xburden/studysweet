import { env } from '../env';
import type { LlmUsage } from '../llm/adapter';

type State = { day: string; spentUsd: number };
const g = globalThis as unknown as { __studysweetSpend?: State };
const utcDay = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);
const state: State = (g.__studysweetSpend ??= { day: utcDay(), spentUsd: 0 });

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

export function spendRemaining(): number {
  return Math.max(0, env().DAILY_SPEND_CAP_USD - spentToday());
}

export function prices() {
  const e = env();
  return {
    input: e.PRICE_INPUT_PER_MTOK ?? 0,
    output: e.PRICE_OUTPUT_PER_MTOK ?? 0,
    cachedInput: e.PRICE_CACHED_INPUT_PER_MTOK ?? e.PRICE_INPUT_PER_MTOK ?? 0,
  };
}

export function costOf(u: LlmUsage): number {
  const p = prices();
  const cached = Math.min(u.cachedInputTokens ?? 0, u.inputTokens);
  return ((u.inputTokens - cached) * p.input + cached * p.cachedInput + u.outputTokens * p.output) / 1_000_000;
}

export function recordSpend(usd: number) {
  roll();
  state.spentUsd += usd;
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

export function assertUnderCap() {
  if (spentToday() >= env().DAILY_SPEND_CAP_USD) throw new SpendCapError();
}
