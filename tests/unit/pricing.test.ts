import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetEnvCache } from '@/server/env';
import { costOf, estimateCost } from '@/server/guard/spend';
import {
  ensurePricing,
  findInPriceList,
  normalizeModelId,
  pricesFor,
  pricingStatus,
  rateAt,
  refreshPricing,
  resetPricing,
  UnknownModelPriceError,
} from '@/server/pricing';

// Trimmed sample of https://ai-gateway.vercel.sh/v1/models
const LIST = {
  data: [
    { id: 'anthropic/claude-sonnet-5.5', pricing: { input: '0.000002', output: '0.00001', input_cache_read: '0.0000001', input_cache_write: '0.0000025' } },
    { id: 'anthropic/claude-sonnet-5.5-batch', pricing: { input: '0.000001', output: '0.000005' } },
    {
      id: 'anthropic/claude-haiku-5.5',
      pricing: {
        input: '0.0000001',
        output: '0.0000005',
        input_tiers: [{ cost: '0.0000001', min: 0, max: 100001 }, { cost: '0.0000005', min: 100001 }],
        output_tiers: [{ cost: '0.0000005', min: 0, max: 100001 }, { cost: '0.0000025', min: 100001 }],
      },
    },
    { id: 'openai/gpt-6', pricing: { input: '0.000003', output: '0.000012' } },
  ],
};
const okFetch = vi.fn(async () => new Response(JSON.stringify(LIST))) as unknown as typeof fetch;
const downFetch = vi.fn(async () => {
  throw new Error('network down');
}) as unknown as typeof fetch;

function setEnv(vars: Record<string, string>) {
  for (const [k, v] of Object.entries(vars)) vi.stubEnv(k, v);
  resetEnvCache();
  resetPricing();
}

afterEach(() => {
  vi.unstubAllEnvs();
  resetEnvCache();
  resetPricing();
});

describe('price list matching', () => {
  it('normalizes model ids across naming styles', () => {
    expect(normalizeModelId('claude-sonnet-5-5')).toBe(normalizeModelId('anthropic/claude-sonnet-5.5'));
    expect(normalizeModelId('claude-sonnet-4-5-20250929')).toBe('claude-sonnet-4-5');
  });
  it('finds the non-batch entry for the provider', () => {
    const p = findInPriceList(LIST.data, 'anthropic', 'claude-sonnet-5-5');
    expect(p?.input.base).toBeCloseTo(2e-6);
    expect(p?.cacheWrite.base).toBeCloseTo(2.5e-6);
    expect(findInPriceList(LIST.data, 'openai', 'claude-sonnet-5-5')).toBeUndefined();
  });
  it('applies tiers by request input size', () => {
    const p = findInPriceList(LIST.data, 'anthropic', 'claude-haiku-5-5')!;
    expect(rateAt(p.input, 50_000)).toBeCloseTo(1e-7);
    expect(rateAt(p.input, 150_000)).toBeCloseTo(5e-7);
  });
});

describe('loading prices', () => {
  beforeEach(() => setEnv({ LLM_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'k' }));

  it('loads the default model from the list with no PRICE_* env', async () => {
    await refreshPricing(okFetch);
    expect(pricingStatus().status).toBe('ready');
    expect(pricesFor().source).toBe('price-list');
    // 1M input + 1M output on Sonnet 5.5 = $2 + $10
    expect(costOf({ inputTokens: 1_000_000, outputTokens: 1_000_000, model: 'claude-sonnet-5-5' })).toBeCloseTo(12);
    expect(estimateCost({ pages: 40, lectures: 1, verify: true, maxOutputTokens: 16000 })).toBeGreaterThan(0);
  });

  it('prices the verify model separately', async () => {
    setEnv({ LLM_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'k', LLM_VERIFY_MODEL: 'claude-haiku-5-5' });
    await refreshPricing(okFetch);
    expect(costOf({ inputTokens: 1_000_000, outputTokens: 0, model: 'claude-haiku-5-5' })).toBeCloseTo(0.5); // tier 2
    expect(costOf({ inputTokens: 10_000, outputTokens: 0, model: 'claude-haiku-5-5' })).toBeCloseTo(0.001);
  });

  it('env prices override the list', async () => {
    setEnv({ LLM_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'k', PRICE_INPUT_PER_MTOK: '1', PRICE_OUTPUT_PER_MTOK: '2' });
    const f = vi.fn(okFetch);
    await refreshPricing(f as unknown as typeof fetch);
    expect(f).not.toHaveBeenCalled();
    expect(pricesFor().source).toBe('env');
  });

  it('rejects an unknown model id as a config error', async () => {
    setEnv({ LLM_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'k', LLM_MODEL: 'claude-nonexistent-9' });
    await expect(refreshPricing(okFetch)).rejects.toBeInstanceOf(UnknownModelPriceError);
  });

  it('stays unavailable (refusing jobs) when the list is unreachable', async () => {
    await refreshPricing(downFetch);
    expect(pricingStatus().status).toBe('unavailable');
    expect(pricingStatus().error).toMatch(/network down/);
    vi.stubGlobal('fetch', downFetch);
    expect(await ensurePricing()).toBe(false);
    vi.unstubAllGlobals();
  });

  it('mock and self-hosted providers are free without a lookup', async () => {
    setEnv({ LLM_PROVIDER: 'mock' });
    const f = vi.fn(okFetch);
    await refreshPricing(f as unknown as typeof fetch);
    expect(f).not.toHaveBeenCalled();
    expect(costOf({ inputTokens: 1e6, outputTokens: 1e6 })).toBe(0);
  });
});
