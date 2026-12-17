import { randomBytes } from 'node:crypto';
import { z } from 'zod';

const bool = (def: boolean) =>
  z
    .enum(['true', 'false', '1', '0', 'yes', 'no'])
    .optional()
    .transform((v) => (v === undefined ? def : v === 'true' || v === '1' || v === 'yes'));

const num = (def: number) => z.coerce.number().positive().default(def);
const int = (def: number) => z.coerce.number().int().positive().default(def);
const optStr = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? v.trim() : undefined));

const EnvSchema = z
  .object({
    NODE_ENV: z.string().default('development'),
    LLM_PROVIDER: z.enum(['anthropic', 'openai', 'openai-compatible', 'mock']).default('anthropic'),
    LLM_MODEL: optStr,
    LLM_VERIFY_MODEL: optStr,
    ANTHROPIC_API_KEY: optStr,
    OPENAI_API_KEY: optStr,
    OPENAI_COMPATIBLE_BASE_URL: optStr,
    OPENAI_COMPATIBLE_API_KEY: optStr,
    PDF_INPUT_MODE: z.enum(['auto', 'native', 'text', 'text+images']).default('auto'),
    PRICE_INPUT_PER_MTOK: z.coerce.number().nonnegative().optional(),
    PRICE_OUTPUT_PER_MTOK: z.coerce.number().nonnegative().optional(),
    PRICE_CACHED_INPUT_PER_MTOK: z.coerce.number().nonnegative().optional(),
    ANTHROPIC_PROMPT_CACHE: z.enum(['off', '5m', '1h']).default('off'),
    TRUSTED_PROXY_HOPS: int(1),
    PDF_RENDERS_PER_IP_PER_HOUR: int(60),
    DAILY_SPEND_CAP_USD: num(10),
    JOBS_PER_IP_PER_HOUR: int(4),
    /** Adaptive practice sets (POST /api/practice): a few cents each. */
    PRACTICE_PER_IP_PER_HOUR: int(20),
    MAX_CONCURRENT_JOBS: int(2),
    MAX_QUEUED_JOBS: int(10),
    MAX_FILES: int(10),
    MAX_FILE_MB: num(50),
    MAX_TOTAL_MB: num(150),
    MAX_PAGES_PER_FILE: int(200),
    JOB_TTL_MINUTES: num(120),
    TRUST_PROXY: bool(true),
    RENDER_SECRET: optStr,
    PORT: int(3000),
    MOCK_DELAY_MS: z.coerce.number().int().nonnegative().default(400),
  })
  .superRefine((e, ctx) => {
    const req = (key: keyof typeof e, why: string) => {
      if (e[key] === undefined) ctx.addIssue({ code: 'custom', path: [key], message: `required ${why}` });
    };
    if (e.LLM_PROVIDER === 'anthropic') req('ANTHROPIC_API_KEY', 'when LLM_PROVIDER=anthropic');
    if (e.LLM_PROVIDER === 'openai') req('OPENAI_API_KEY', 'when LLM_PROVIDER=openai');
    if (e.LLM_PROVIDER === 'openai-compatible') req('OPENAI_COMPATIBLE_BASE_URL', 'when LLM_PROVIDER=openai-compatible');
    if (e.LLM_PROVIDER === 'openai' || e.LLM_PROVIDER === 'openai-compatible') {
      req('LLM_MODEL', `when LLM_PROVIDER=${e.LLM_PROVIDER}`);
    }
    if ((e.PRICE_INPUT_PER_MTOK === undefined) !== (e.PRICE_OUTPUT_PER_MTOK === undefined)) {
      ctx.addIssue({ code: 'custom', path: ['PRICE_INPUT_PER_MTOK'], message: 'set both PRICE_INPUT_PER_MTOK and PRICE_OUTPUT_PER_MTOK, or neither' });
    }
    if (e.MAX_TOTAL_MB < e.MAX_FILE_MB) {
      ctx.addIssue({ code: 'custom', path: ['MAX_TOTAL_MB'], message: 'must be >= MAX_FILE_MB' });
    }
  });

export type Env = z.infer<typeof EnvSchema> & { RENDER_SECRET: string; LLM_MODEL: string };

/** Default model per provider, so LLM_MODEL is optional for these. */
export const DEFAULT_MODELS: Partial<Record<string, string>> = { anthropic: 'claude-sonnet-5-5', mock: 'mock' };

const g = globalThis as unknown as { __studysweetEnv?: Env };

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.') || '(env)'}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}\nSee .env.example.`);
  }
  const e = parsed.data;
  return {
    ...e,
    // Print tokens are minted and verified by this same process (single
    // replica), so a random per-process secret is enough by default.
    RENDER_SECRET: e.RENDER_SECRET ?? randomBytes(32).toString('hex'),
    LLM_MODEL: e.LLM_MODEL ?? DEFAULT_MODELS[e.LLM_PROVIDER] ?? '',
  };
}

/** Lazily validated, cached env. Throws a readable error on misconfiguration. */
export function env(): Env {
  if (!g.__studysweetEnv) g.__studysweetEnv = loadEnv();
  return g.__studysweetEnv;
}

/** For tests only. */
export function resetEnvCache() {
  g.__studysweetEnv = undefined;
}
