import type { ZodType } from 'zod';
import { LlmError, SchemaMismatchError, type GenerateArgs, type LlmAdapter, type LlmUsage } from '../llm/adapter';
import { repairPrompt } from '../prompts';

export type UsageSink = (u: LlmUsage) => void;

/**
 * Call the adapter; if the output fails schema validation, do one repair
 * round ("fix this JSON to match the schema") before giving up. Usage is
 * reported on every path that has it, including failures (they're billed).
 */
export async function callLlm<T>(adapter: LlmAdapter, args: GenerateArgs<T>, onUsage: UsageSink): Promise<T> {
  try {
    const r = await adapter.generate(args);
    onUsage(r.usage);
    return r.output;
  } catch (err) {
    if (err instanceof LlmError && err.usage) onUsage(err.usage);
    if (!(err instanceof SchemaMismatchError)) throw err;
    onUsage(err.usage);
    if (!err.rawText.trim()) throw new LlmError('The model returned an empty response.', true);
    const reason = err.reason instanceof Error ? err.reason.message : String(err.reason);
    try {
      const r = await adapter.generate({
        ...args,
        task: 'repair',
        parts: [{ type: 'text', text: repairPrompt(reason.slice(0, 4000), err.rawText) }],
        schema: args.schema as ZodType<T>,
        cacheKey: undefined,
      });
      onUsage(r.usage);
      return r.output;
    } catch (repairErr) {
      if (repairErr instanceof SchemaMismatchError || (repairErr instanceof LlmError && repairErr.usage)) {
        onUsage((repairErr as SchemaMismatchError | LlmError).usage!);
      }
      if (repairErr instanceof SchemaMismatchError) {
        throw new LlmError('The model returned malformed output twice for this lecture.', true);
      }
      throw repairErr;
    }
  }
}
