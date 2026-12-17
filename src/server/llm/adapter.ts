import type { ZodType } from 'zod';

export type LlmPart =
  | { type: 'text'; text: string }
  | { type: 'pdf'; data: Uint8Array; name: string }
  | { type: 'image'; data: Uint8Array; mediaType: 'image/png' };

export type LlmTask =
  | 'lecture'
  | 'lectureChunk'
  | 'lectureContent'
  | 'lectureMcqs'
  | 'merge'
  | 'verify'
  | 'combine'
  | 'repair'
  | 'practice'
  | 'practiceVerify';

export type LlmUsage = {
  inputTokens: number;
  outputTokens: number;
  /** Input tokens read from the provider's prompt cache (subset of inputTokens). */
  cachedInputTokens?: number;
  /** Input tokens written to the prompt cache (subset of inputTokens; billed at a premium). */
  cacheWriteTokens?: number;
  /** Model that produced this usage (for per-model pricing). */
  model?: string;
};

export type GenerateArgs<T> = {
  /** Which pipeline step this is (used by the mock adapter and logging). */
  task: LlmTask;
  /** Extra context for the mock adapter, e.g. which lecture this is. */
  meta?: { lectureIndex?: number; lectureCount?: number; practiceCounts?: number[] };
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
    /** Tokens consumed by the failed call, if known (still billed). */
    readonly usage?: LlmUsage,
    /** 'length' = the response hit the output-token limit. */
    readonly kind: 'length' | 'other' = 'other',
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
    readonly usage: LlmUsage,
  ) {
    super('Model output did not match the expected schema.');
    this.name = 'SchemaMismatchError';
  }
}
