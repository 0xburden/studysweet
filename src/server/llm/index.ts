import { env } from '../env';
import type { LlmAdapter } from './adapter';
import { createAnthropicAdapter } from './anthropic';
import { createMockAdapter } from './mock';
import { createOpenAiAdapter } from './openai';
import { createOpenAiCompatibleAdapter } from './openaiCompatible';

const g = globalThis as unknown as { __studysweetAdapter?: LlmAdapter };

export function getAdapter(): LlmAdapter {
  if (g.__studysweetAdapter) return g.__studysweetAdapter;
  const e = env();
  let adapter: LlmAdapter;
  switch (e.LLM_PROVIDER) {
    case 'anthropic':
      adapter = createAnthropicAdapter({ apiKey: e.ANTHROPIC_API_KEY!, model: e.LLM_MODEL, promptCache: e.ANTHROPIC_PROMPT_CACHE });
      break;
    case 'openai':
      adapter = createOpenAiAdapter({
        apiKey: e.OPENAI_API_KEY!,
        model: e.LLM_MODEL,
        nativePdf: e.PDF_INPUT_MODE === 'auto' || e.PDF_INPUT_MODE === 'native',
      });
      break;
    case 'openai-compatible':
      adapter = createOpenAiCompatibleAdapter({
        baseURL: e.OPENAI_COMPATIBLE_BASE_URL!,
        apiKey: e.OPENAI_COMPATIBLE_API_KEY,
        model: e.LLM_MODEL,
        images: e.PDF_INPUT_MODE !== 'text',
      });
      break;
    case 'mock':
      adapter = createMockAdapter({ delayMs: e.MOCK_DELAY_MS });
      break;
  }
  // Cache in production only: in dev, HMR would otherwise keep a stale adapter
  // built from old module code.
  if (e.NODE_ENV === 'production') g.__studysweetAdapter = adapter;
  return adapter;
}

/** How PDFs are fed to the model for this adapter + PDF_INPUT_MODE. */
export function pdfInputMode(adapter: LlmAdapter): 'native' | 'text' | 'text+images' {
  const mode = env().PDF_INPUT_MODE;
  if (mode === 'native') return adapter.capabilities.nativePdf ? 'native' : 'text+images';
  if (mode === 'text') return 'text';
  if (mode === 'text+images') return adapter.capabilities.images ? 'text+images' : 'text';
  // auto
  if (adapter.capabilities.nativePdf) return 'native';
  return adapter.capabilities.images ? 'text+images' : 'text';
}
