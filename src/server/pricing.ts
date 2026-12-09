import { env } from './env';

/**
 * Per-token model prices, looked up automatically so no PRICE_* env vars are
 * needed. Source: the Vercel AI Gateway public model list (no key required).
 * PRICE_INPUT_PER_MTOK / PRICE_OUTPUT_PER_MTOK (+ optional
 * PRICE_CACHED_INPUT_PER_MTOK) override the lookup for LLM_MODEL.
 *
 * Note these are the Gateway's published prices, which normally match the
 * provider's list prices but are not guaranteed to.
 */
export const PRICE_LIST_URL = 'https://ai-gateway.vercel.sh/v1/models';
const REFRESH_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 60 * 1000;

/** USD per token. `tiers` (by request input tokens) override `base` when present. */
export type Rate = { base: number; tiers?: Array<{ cost: number; min: number; max?: number }> };
export type ModelPrices = {
  input: Rate;
  output: Rate;
  cacheRead: Rate;
  cacheWrite: Rate;
  source: 'price-list' | 'env' | 'free';
};

type GatewayTier = { cost: string; min: number; max?: number };
type GatewayModel = {
  id: string;
  pricing?: {
    input?: string;
    output?: string;
    input_cache_read?: string;
    input_cache_write?: string;
    input_tiers?: GatewayTier[];
    output_tiers?: GatewayTier[];
    input_cache_read_tiers?: GatewayTier[];
    input_cache_write_tiers?: GatewayTier[];
  } | null;
};

type State = {
  prices: Map<string, ModelPrices>;
  status: 'idle' | 'loading' | 'ready' | 'unavailable';
  error?: string;
  fetchedAt?: number;
  inflight?: Promise<void>;
  timer?: ReturnType<typeof setTimeout>;
};
const g = globalThis as unknown as { __studysweetPricing?: State };
const state: State = (g.__studysweetPricing ??= { prices: new Map(), status: 'idle' });

/** "claude-sonnet-5-5", "anthropic/claude-sonnet-5.5", "claude-sonnet-4-5-20250929" → comparable keys. */
export function normalizeModelId(id: string): string {
  return id
    .toLowerCase()
    .replace(/^.*\//, '')
    .replace(/-\d{8}$/, '')
    .replace(/[._]/g, '-');
}

const num = (s: string | undefined) => (s === undefined ? undefined : Number(s));
const rate = (base: string | undefined, tiers: GatewayTier[] | undefined, fallback = 0): Rate => ({
  base: num(base) ?? fallback,
  tiers: tiers?.map((t) => ({ cost: Number(t.cost), min: t.min, max: t.max })),
});

/** Find a model's prices in the Gateway list (`<provider>/<model>`, non-batch). */
export function findInPriceList(models: GatewayModel[], provider: string, modelId: string): ModelPrices | undefined {
  const want = normalizeModelId(modelId);
  const hit = models.find(
    (m) => m.id.startsWith(`${provider}/`) && !m.id.endsWith('-batch') && normalizeModelId(m.id) === want && m.pricing,
  );
  const p = hit?.pricing;
  if (!p?.input || !p.output) return undefined;
  const input = rate(p.input, p.input_tiers);
  return {
    input,
    output: rate(p.output, p.output_tiers),
    cacheRead: rate(p.input_cache_read, p.input_cache_read_tiers, input.base),
    cacheWrite: rate(p.input_cache_write, p.input_cache_write_tiers, input.base),
    source: 'price-list',
  };
}

/** Per-token cost for a request with `inputTokens` of input (selects the tier). */
export function rateAt(r: Rate, inputTokens: number): number {
  const tier = r.tiers?.find((t) => inputTokens >= t.min && (t.max === undefined || inputTokens < t.max));
  return tier?.cost ?? r.base;
}

function envPrices(): ModelPrices | undefined {
  const e = env();
  if (e.PRICE_INPUT_PER_MTOK === undefined || e.PRICE_OUTPUT_PER_MTOK === undefined) return undefined;
  const input = e.PRICE_INPUT_PER_MTOK / 1e6;
  return {
    input: { base: input },
    output: { base: e.PRICE_OUTPUT_PER_MTOK / 1e6 },
    cacheRead: { base: (e.PRICE_CACHED_INPUT_PER_MTOK ?? e.PRICE_INPUT_PER_MTOK * 0.1) / 1e6 },
    cacheWrite: { base: input * 1.25 },
    source: 'env',
  };
}

const FREE: ModelPrices = {
  input: { base: 0 },
  output: { base: 0 },
  cacheRead: { base: 0 },
  cacheWrite: { base: 0 },
  source: 'free',
};

/** Thrown when the price list loaded but doesn't know a configured model (a config error). */
export class UnknownModelPriceError extends Error {}

function modelsToPrice(): string[] {
  const e = env();
  return [...new Set([e.LLM_MODEL, e.LLM_VERIFY_MODEL].filter((m): m is string => !!m))];
}

async function load(fetchImpl: typeof fetch = fetch): Promise<void> {
  const e = env();
  const models = modelsToPrice();
  const next = new Map<string, ModelPrices>();
  // Mock and self-hosted models cost nothing per token unless prices are given.
  if (e.LLM_PROVIDER === 'mock' || e.LLM_PROVIDER === 'openai-compatible') {
    for (const m of models) next.set(m, m === e.LLM_MODEL ? (envPrices() ?? FREE) : FREE);
    state.prices = next;
    state.status = 'ready';
    return;
  }
  const fromEnv = envPrices();
  if (fromEnv) next.set(e.LLM_MODEL, fromEnv);
  const missing = models.filter((m) => !next.has(m));
  if (missing.length) {
    const res = await fetchImpl(PRICE_LIST_URL, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`price list returned HTTP ${res.status}`);
    const body = (await res.json()) as { data?: GatewayModel[] };
    const list = body.data ?? [];
    for (const m of missing) {
      const p = findInPriceList(list, e.LLM_PROVIDER, m);
      if (!p) {
        throw new UnknownModelPriceError(
          `No published price found for ${e.LLM_PROVIDER} model "${m}" (${PRICE_LIST_URL}). ` +
            'Check the model id, or set PRICE_INPUT_PER_MTOK and PRICE_OUTPUT_PER_MTOK.',
        );
      }
      next.set(m, p);
    }
  }
  if (e.ANTHROPIC_PROMPT_CACHE === '1h') {
    // 1-hour cache writes cost 2× input (the list price is for 5-minute writes).
    for (const p of next.values()) p.cacheWrite = { base: p.input.base * 2, tiers: p.input.tiers?.map((t) => ({ ...t, cost: t.cost * 2 })) };
  }
  state.prices = next;
  state.status = 'ready';
  state.fetchedAt = Date.now();
  state.error = undefined;
}

function schedule(ms: number) {
  if (state.timer) clearTimeout(state.timer);
  state.timer = setTimeout(() => void refreshPricing(), ms);
  state.timer.unref?.();
}

/**
 * Load prices (once at boot, then daily). Network failures keep the server
 * up but refuse new jobs until prices load (retried every minute); an unknown
 * model id rejects with UnknownModelPriceError.
 */
export function refreshPricing(fetchImpl?: typeof fetch): Promise<void> {
  if (state.inflight) return state.inflight;
  if (state.status !== 'ready') state.status = 'loading';
  state.inflight = load(fetchImpl)
    .then(() => {
      const summary = [...state.prices.entries()]
        .map(([m, p]) => `${m}: $${(p.input.base * 1e6).toFixed(2)} in / $${(p.output.base * 1e6).toFixed(2)} out per MTok (${p.source})`)
        .join('; ');
      console.info(`[pricing] ${summary}`);
      schedule(REFRESH_MS);
    })
    .catch((err) => {
      if (err instanceof UnknownModelPriceError) {
        state.status = 'unavailable';
        state.error = err.message;
        throw err;
      }
      // Keep previously loaded prices on a failed refresh.
      if (state.prices.size === 0) state.status = 'unavailable';
      state.error = `Could not load model prices: ${(err as Error).message}`;
      console.error(`[pricing] ${state.error}; retrying in 60s`);
      schedule(RETRY_MS);
    })
    .finally(() => {
      state.inflight = undefined;
    });
  return state.inflight;
}

/** Make sure prices are loaded (used before accepting a job). */
export async function ensurePricing(): Promise<boolean> {
  if (state.status === 'ready') return true;
  await refreshPricing().catch(() => {});
  return (state.status as State['status']) === 'ready';
}

export function pricingStatus() {
  return { status: state.status, error: state.error ?? null, fetchedAt: state.fetchedAt ?? null };
}

/** Prices for a model (falls back to LLM_MODEL's prices, then free). */
export function pricesFor(model?: string): ModelPrices {
  const e = env();
  return state.prices.get(model ?? e.LLM_MODEL) ?? state.prices.get(e.LLM_MODEL) ?? FREE;
}

/** For tests. */
export function resetPricing() {
  if (state.timer) clearTimeout(state.timer);
  state.prices = new Map();
  state.status = 'idle';
  state.error = undefined;
  state.inflight = undefined;
}
