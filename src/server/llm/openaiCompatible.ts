import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { createAiSdkAdapter } from './aiSdk';
import type { LlmAdapter } from './adapter';

/**
 * Self-hosted OpenAI-compatible endpoint (vLLM, Ollama, LM Studio, ...).
 * No native PDF: the pipeline extracts text per page and, when `images` is
 * on, rasterizes pages with a missing/garbled text layer.
 */
export function createOpenAiCompatibleAdapter(opts: {
  baseURL: string;
  apiKey?: string;
  model: string;
  images: boolean;
}): LlmAdapter {
  const provider = createOpenAICompatible({
    name: 'selfhosted',
    baseURL: opts.baseURL,
    apiKey: opts.apiKey,
    supportsStructuredOutputs: true,
    includeUsage: true,
  });
  return createAiSdkAdapter({
    id: 'openai-compatible',
    model: opts.model,
    capabilities: { nativePdf: false, images: opts.images, maxPdfPagesPerCall: 100 },
    languageModel: (id) => provider(id),
  });
}
