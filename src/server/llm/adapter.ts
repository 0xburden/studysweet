import type { ZodType } from 'zod';

export type LlmPart =
  | { type: 'text'; text: string }
  | { type: 'pdf'; data: Uint8Array; name: string }
  | { type: 'image'; data: Uint8Array; mediaType: 'image/png' };

export type LlmTask = 'lecture' | 'lectureChunk' | 'merge' | 'verify' | 'combine' | 'repair';

export type LlmUsage = { inputTokens: number; outputTokens: number; cachedInputTokens?: number };

export type GenerateArgs<T> = {
  /** Which pipeline step this is (used by the mock adapter and logging). */
  task: LlmTask;
  /** Extra context for the mock adapter, e.g. which lecture this is. */
  meta?: { lectureIndex?: number; lectureCount?: number };
  system: string;
  parts: LlmPart[];
  schema: ZodType<T>;
  maxOutputTokens: number;
  signal: AbortSignal;
  /** Reuse the PDF across generate + verify calls (provider prompt caching). */
  cacheKey?: string;
  /** Override the adapter's default model (e.g. LLM_VERIFY_MODEL). */
  model?: string;
};

export type GenerateResult<T> = { output: T; usage: LlmUsage; model: string };

export interface LlmAdapter {
  id: 'anthropic' | 'openai' | 'openai-compatible' | 'mock';
  model: string;
  capabilities: { nativePdf: boolean; images: boolean; maxPdfPagesPerCall: number };
  generate<T>(args: GenerateArgs<T>): Promise<GenerateResult<T>>;
}

export class LlmError extends Error {
  constructor(
    message: string,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'LlmError';
  }
}

/** The model answered, but its JSON did not validate. Carries the raw text for a repair pass. */
export class SchemaMismatchError extends Error {
  constructor(
    readonly rawText: string,
    readonly reason: unknown,
    readonly usage: { inputTokens: number; outputTokens: number },
  ) {
    super('Model output did not match the expected schema.');
    this.name = 'SchemaMismatchError';
  }
}
