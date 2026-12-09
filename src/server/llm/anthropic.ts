import { createAnthropic } from '@ai-sdk/anthropic';
import { createAiSdkAdapter } from './aiSdk';
import type { LlmAdapter } from './adapter';

/**
 * Anthropic (default). PDFs are sent natively: Claude reads each page as text
 * plus an image, so image-only slides and broken text layers still work.
 * Max 100 pages per request for models with < 1M context.
 */
export function createAnthropicAdapter(opts: { apiKey: string; model: string; promptCache: 'off' | '5m' | '1h' }): LlmAdapter {
  const anthropic = createAnthropic({ apiKey: opts.apiKey });
  return createAiSdkAdapter({
    id: 'anthropic',
    model: opts.model,
    capabilities: { nativePdf: true, images: true, maxPdfPagesPerCall: 100 },
    languageModel: (id) => anthropic(id),
    // Prompt caching of the PDF prefix (generate → verify). Off by default: a
    // long generate call can outlive the 5-minute cache, and a different output
    // schema may invalidate the prefix. Measure with the logged cache reads.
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
