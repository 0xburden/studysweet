import { NoObjectGeneratedError, Output, streamText, type LanguageModel, type ModelMessage } from 'ai';
import type { GenerateArgs, GenerateResult, LlmAdapter, LlmPart } from './adapter';
import { LlmError, SchemaMismatchError } from './adapter';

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
        maxRetries: 2,
        providerOptions: opts.providerOptions,
        onError: ({ error }) => {
          streamError = error;
        },
      });
      try {
        const [output, usage, finishReason] = await Promise.all([result.output, result.usage, result.finishReason]);
        if (finishReason === 'length') {
          throw new LlmError('The model ran out of output tokens before finishing this section.', true);
        }
        return {
          output: output as T,
          model: modelId,
          usage: {
            inputTokens: usage.inputTokens ?? 0,
            outputTokens: usage.outputTokens ?? 0,
            cachedInputTokens: usage.inputTokenDetails?.cacheReadTokens ?? undefined,
          },
        };
      } catch (err) {
        if (args.signal.aborted) throw err;
        if (NoObjectGeneratedError.isInstance(err)) {
          // Surface the raw text so the caller can attempt a repair pass.
          throw new SchemaMismatchError(err.text ?? '', err.cause ?? err, {
            inputTokens: err.usage?.inputTokens ?? 0,
            outputTokens: err.usage?.outputTokens ?? 0,
          });
        }
        throw streamError ?? err;
      }
    },
  };
}
