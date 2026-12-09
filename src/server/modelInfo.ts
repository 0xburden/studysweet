import { env } from './env';

/**
 * Per-model limits (max output tokens, context window), read from the
 * provider's models API at startup so budgets match the actual model:
 * e.g. claude-sonnet-5-5 reports max_tokens 128000, max_input_tokens 1000000.
 * Falls back to conservative defaults if the lookup fails.
 */
export type ModelLimits = { maxOutputTokens: number; maxInputTokens: number; source: 'api' | 'default' };

const DEFAULT_LIMITS: ModelLimits = { maxOutputTokens: 32_000, maxInputTokens: 200_000, source: 'default' };
/** Never ask for more than this per call, even if the model allows it (time + runaway cost bound). */
export const OUTPUT_CEILING = 64_000;

type State = { limits: Map<string, ModelLimits>; inflight?: Promise<void>; loaded: boolean };
const g = globalThis as unknown as { __studysweetModelInfo?: State };
const state: State = (g.__studysweetModelInfo ??= { limits: new Map(), loaded: false });

async function fetchAnthropic(model: string, apiKey: string, fetchImpl: typeof fetch): Promise<ModelLimits | undefined> {
  const res = await fetchImpl(`https://api.anthropic.com/v1/models/${encodeURIComponent(model)}`, {
    headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return undefined;
  const body = (await res.json()) as { max_tokens?: number; max_input_tokens?: number };
  if (!body.max_tokens) return undefined;
  return {
    maxOutputTokens: body.max_tokens,
    maxInputTokens: body.max_input_tokens ?? DEFAULT_LIMITS.maxInputTokens,
    source: 'api',
  };
}

/** Load limits for LLM_MODEL and LLM_VERIFY_MODEL. Never throws: falls back to defaults. */
export function loadModelInfo(fetchImpl: typeof fetch = fetch): Promise<void> {
  if (state.inflight) return state.inflight;
  state.inflight = (async () => {
    const e = env();
    const models = [...new Set([e.LLM_MODEL, e.LLM_VERIFY_MODEL].filter((m): m is string => !!m))];
    for (const m of models) {
      let limits: ModelLimits | undefined;
      try {
        if (e.LLM_PROVIDER === 'anthropic' && e.ANTHROPIC_API_KEY) limits = await fetchAnthropic(m, e.ANTHROPIC_API_KEY, fetchImpl);
      } catch (err) {
        console.warn(`[models] could not read limits for ${m}: ${(err as Error).message}`);
      }
      state.limits.set(m, limits ?? DEFAULT_LIMITS);
      const l = state.limits.get(m)!;
      console.info(`[models] ${m}: max output ${l.maxOutputTokens}, context ${l.maxInputTokens} (${l.source})`);
    }
    state.loaded = true;
  })().finally(() => {
    state.inflight = undefined;
  });
  return state.inflight;
}

export async function ensureModelInfo(): Promise<void> {
  if (!state.loaded) await loadModelInfo();
}

export function modelLimits(model?: string): ModelLimits {
  return state.limits.get(model ?? env().LLM_MODEL) ?? DEFAULT_LIMITS;
}

/** Output budget for one call: the model's max, capped at OUTPUT_CEILING. */
export function outputCap(model?: string): number {
  return Math.min(modelLimits(model).maxOutputTokens, OUTPUT_CEILING);
}

/**
 * Anthropic's per-request PDF page limit: 100 pages for models with a context
 * window under 1M tokens, 600 otherwise.
 */
export function anthropicPdfPageLimit(model?: string): number {
  return modelLimits(model).maxInputTokens >= 1_000_000 ? 600 : 100;
}

/** For tests. */
export function resetModelInfo() {
  state.limits = new Map();
  state.loaded = false;
  state.inflight = undefined;
}
