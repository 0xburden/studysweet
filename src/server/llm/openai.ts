import { createOpenAI } from '@ai-sdk/openai';
import { createAiSdkAdapter } from './aiSdk';
import type { LlmAdapter } from './adapter';

/** OpenAI. Sends PDFs natively when `nativePdf` (PDF_INPUT_MODE auto/native). */
export function createOpenAiAdapter(opts: { apiKey: string; model: string; nativePdf: boolean }): LlmAdapter {
  const openai = createOpenAI({ apiKey: opts.apiKey });
  return createAiSdkAdapter({
    id: 'openai',
    model: opts.model,
    capabilities: { nativePdf: opts.nativePdf, images: true, maxPdfPagesPerCall: 100 },
    languageModel: (id) => openai(id),
    // Draft schemas use .nullable() (never .optional()) so strict mode accepts them.
    providerOptions: { openai: { strictJsonSchema: true } },
  });
}
