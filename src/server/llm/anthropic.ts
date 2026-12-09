import { createAnthropic } from '@ai-sdk/anthropic';
import { createAiSdkAdapter } from './aiSdk';
import type { LlmAdapter } from './adapter';

/**
 * Anthropic (default). PDFs are sent natively: Claude reads each page as text
 * plus an image, so image-only slides and broken text layers still work.
 * Max 100 pages per request for models with < 1M context.
 */
export function createAnthropicAdapter(opts: { apiKey: string; model: string }): LlmAdapter {
  const anthropic = createAnthropic({ apiKey: opts.apiKey });
  return createAiSdkAdapter({
    id: 'anthropic',
    model: opts.model,
    capabilities: { nativePdf: true, images: true, maxPdfPagesPerCall: 100 },
    languageModel: (id) => anthropic(id),
    cachePartOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } },
  });
}
