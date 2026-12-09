import type { ZodType } from 'zod';
import { SchemaMismatchError, type GenerateArgs, type LlmAdapter, type LlmUsage } from '../llm/adapter';
import { repairPrompt } from '../prompts';

export type UsageSink = (u: LlmUsage) => void;

/**
 * Call the adapter; if the output fails schema validation, do one repair
 * round ("fix this JSON to match the schema") before giving up.
 */
export async function callLlm<T>(adapter: LlmAdapter, args: GenerateArgs<T>, onUsage: UsageSink): Promise<T> {
  try {
    const r = await adapter.generate(args);
    onUsage(r.usage);
    return r.output;
  } catch (err) {
    if (!(err instanceof SchemaMismatchError) || !err.rawText.trim()) throw err;
    onUsage(err.usage);
    const reason = err.reason instanceof Error ? err.reason.message : String(err.reason);
    const r = await adapter.generate({
      ...args,
      task: 'repair',
      parts: [{ type: 'text', text: repairPrompt(reason.slice(0, 4000), err.rawText) }],
      schema: args.schema as ZodType<T>,
      cacheKey: undefined,
    });
    onUsage(r.usage);
    return r.output;
  }
}
