import { createAnthropic } from '@ai-sdk/anthropic';
import { createAiSdkAdapter } from './aiSdk';
import type { LlmAdapter } from './adapter';
import { anthropicPdfPageLimit } from '../modelInfo';

/**
 * Anthropic (default). PDFs are sent natively: Claude reads each page as text
 * plus an image, so image-only slides and broken text layers still work.
 * Max 100 PDF pages per request for models with < 1M context, 600 otherwise.
 */
export function createAnthropicAdapter(opts: { apiKey: string; model: string; promptCache: 'off' | '5m' | '1h' }): LlmAdapter {
  const anthropic = createAnthropic({ apiKey: opts.apiKey });
  return createAiSdkAdapter({
    id: 'anthropic',
    model: opts.model,
    capabilities: {
      nativePdf: true,
      images: true,
      // 600 pages for 1M-context models, else 100 (read from the models API at boot).
      get maxPdfPagesPerCall() {
        return anthropicPdfPageLimit(opts.model);
      },
    },
    languageModel: (id) => anthropic(id),
    // Prompt caching of the PDF prefix. Off by default: measured, a different
    // structured-output schema invalidates the cache, and generate, split, and
    // verify each use their own schema (one shared schema exceeds Anthropic's
    // grammar size limit), so there's nothing to reuse; caching would only
    // add the cache-write premium.
    cachePartOptions:
      opts.promptCache === 'off'
        ? undefined
        : {
            anthropic: {
              cacheControl: opts.promptCache === '1h' ? { type: 'ephemeral', ttl: '1h' } : { type: 'ephemeral' },
            },
          },
  });
}
