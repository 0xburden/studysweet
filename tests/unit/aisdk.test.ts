import { describe, expect, it } from 'vitest';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { z } from 'zod';
import { LlmError, SchemaMismatchError } from '@/server/llm/adapter';
import { createAiSdkAdapter } from '@/server/llm/aiSdk';
import { callLlm } from '@/server/pipeline/llmCall';

function model(text: string, finish: 'stop' | 'length' = 'stop') {
  const deltas = text.match(/[\s\S]{1,8}/g) ?? [];
  return new MockLanguageModelV4({
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [
          { type: 'text-start', id: 't' },
          ...deltas.map((delta) => ({ type: 'text-delta' as const, id: 't', delta })),
          { type: 'text-end', id: 't' },
          {
            type: 'finish',
            finishReason: { unified: finish, raw: undefined },
            logprobs: undefined,
            usage: {
              inputTokens: { total: 100, noCache: 80, cacheRead: 20, cacheWrite: undefined },
              outputTokens: { total: 50, text: 50, reasoning: undefined },
            },
          },
        ],
      }),
    }),
  });
}

function adapterFor(texts: Array<[string, 'stop' | 'length']>) {
  let call = 0;
  return createAiSdkAdapter({
    id: 'mock',
    model: 'm',
    capabilities: { nativePdf: true, images: true, maxPdfPagesPerCall: 100 },
    languageModel: () => {
      const [t, f] = texts[Math.min(call++, texts.length - 1)];
      return model(t, f);
    },
  });
}

const schema = z.object({ title: z.string(), n: z.number() });
const args = {
  task: 'lecture' as const,
  system: 's',
  parts: [{ type: 'text' as const, text: 'hi' }],
  schema,
  maxOutputTokens: 100,
  signal: new AbortController().signal,
};

describe('AI SDK adapter', () => {
  it('returns structured output and usage', async () => {
    const r = await adapterFor([['{"title":"CKD","n":3}', 'stop']]).generate(args);
    expect(r.output).toEqual({ title: 'CKD', n: 3 });
    expect(r.usage).toMatchObject({ inputTokens: 100, outputTokens: 50, cachedInputTokens: 20 });
  });

  it('turns truncated output into a non-repairable LlmError with usage', async () => {
    const err = await adapterFor([['{"title":"CK', 'length']]).generate(args).catch((e) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).usage?.inputTokens).toBe(100);
  });

  it('schema mismatch → one repair call, and all usage is reported', async () => {
    const usages: number[] = [];
    const a = adapterFor([
      ['{"title":"CKD","n":"three"}', 'stop'],
      ['{"title":"CKD","n":3}', 'stop'],
    ]);
    const out = await callLlm(a, args, (u) => usages.push(u.inputTokens));
    expect(out).toEqual({ title: 'CKD', n: 3 });
    expect(usages).toEqual([100, 100]);
  });

  it('gives up after a failed repair, still reporting usage', async () => {
    const usages: number[] = [];
    const a = adapterFor([['{"title":1}', 'stop']]);
    await expect(a.generate(args)).rejects.toBeInstanceOf(SchemaMismatchError);
    await expect(callLlm(a, args, (u) => usages.push(u.inputTokens))).rejects.toBeInstanceOf(LlmError);
    expect(usages).toEqual([100, 100]);
  });
});
