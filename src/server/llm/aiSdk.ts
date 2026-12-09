import { NoObjectGeneratedError, Output, streamText, type LanguageModel, type LanguageModelUsage, type ModelMessage } from 'ai';
import type { GenerateArgs, GenerateResult, LlmAdapter, LlmPart } from './adapter';
import { LlmError, SchemaMismatchError, type LlmUsage } from './adapter';

/** Abort calls whose stream stalls or runs far too long, so a job can't hang. */
const TIMEOUTS = { firstChunkMs: 180_000, chunkMs: 120_000, totalMs: 40 * 60_000 };

function toUsage(u: Partial<LanguageModelUsage> | undefined, model: string): LlmUsage {
  return {
    inputTokens: u?.inputTokens ?? 0,
    outputTokens: u?.outputTokens ?? 0,
    cachedInputTokens: u?.inputTokenDetails?.cacheReadTokens ?? undefined,
    cacheWriteTokens: u?.inputTokenDetails?.cacheWriteTokens ?? undefined,
    model,
  };
}

type ProviderOptions = NonNullable<Parameters<typeof streamText>[0]['providerOptions']>;

export type AiSdkAdapterOptions = {
  id: LlmAdapter['id'];
  model: string;
  capabilities: LlmAdapter['capabilities'];
  languageModel: (modelId: string) => LanguageModel;
  /** Provider options applied to every call (e.g. strict JSON schema). */
  providerOptions?: ProviderOptions;
  /** Part-level provider options for the cacheable PDF part. */
  cachePartOptions?: ProviderOptions;
};

function toContent(parts: LlmPart[], cachePartOptions: ProviderOptions | undefined, cacheKey: string | undefined) {
  // Mark the last PDF/image part as a cache breakpoint so the verify pass can
  // reuse the (identical) system + document prefix.
  let lastDocIdx = -1;
  parts.forEach((p, i) => {
    if (p.type !== 'text') lastDocIdx = i;
  });
  return parts.map((p, i) => {
    const providerOptions = cacheKey && cachePartOptions && i === lastDocIdx ? cachePartOptions : undefined;
    if (p.type === 'text') return { type: 'text' as const, text: p.text };
    if (p.type === 'pdf') {
      return {
        type: 'file' as const,
        data: p.data,
        mediaType: 'application/pdf',
        filename: p.name,
        ...(providerOptions ? { providerOptions } : {}),
      };
    }
    return {
      type: 'file' as const,
      data: p.data,
      mediaType: p.mediaType,
      ...(providerOptions ? { providerOptions } : {}),
    };
  });
}

/** Shared adapter implementation on top of the Vercel AI SDK. */
export function createAiSdkAdapter(opts: AiSdkAdapterOptions): LlmAdapter {
  return {
    id: opts.id,
    model: opts.model,
    capabilities: opts.capabilities,
    async generate<T>(args: GenerateArgs<T>): Promise<GenerateResult<T>> {
      const modelId = args.model ?? opts.model;
      const messages: ModelMessage[] = [
        { role: 'user', content: toContent(args.parts, opts.cachePartOptions, args.cacheKey) },
      ];
      let streamError: unknown;
      // streamText (not generateText) so long outputs don't hit idle timeouts.
      const result = streamText({
        model: opts.languageModel(modelId),
        instructions: args.system,
        messages,
        output: Output.object({ schema: args.schema }),
        maxOutputTokens: args.maxOutputTokens,
        abortSignal: args.signal,
        timeout: TIMEOUTS,
        maxRetries: 2,
        providerOptions: opts.providerOptions,
        onError: ({ error }) => {
          streamError = error;
        },
      });
      try {
        const [output, usage] = await Promise.all([result.output, result.usage]);
        const u = toUsage(usage, modelId);
        if (args.cacheKey && opts.cachePartOptions) {
          console.info(`[llm] ${args.task} cache read=${u.cachedInputTokens ?? 0} write=${u.cacheWriteTokens ?? 0} input=${u.inputTokens}`);
        }
        return { output: output as T, model: modelId, usage: u };
      } catch (err) {
        if (args.signal.aborted) throw err;
        if (NoObjectGeneratedError.isInstance(err)) {
          const u = toUsage(err.usage, modelId);
          if (err.finishReason === 'length') {
            // Truncated JSON: a repair pass would have to re-emit everything and hit the same limit.
            throw new LlmError(
              'This lecture produced more content than fits in one response. Try the "quick" depth or fewer MCQs per lecture.',
              false,
              u,
              'length',
            );
          }
          // Surface the raw text so the caller can attempt a repair pass.
          throw new SchemaMismatchError(err.text ?? '', err.cause ?? err, u);
        }
        throw streamError ?? err;
      }
    },
  };
}
