import PQueue from 'p-queue';
import { RetryError } from 'ai';
import { CombineDraftSchema, type CombineDraft, type Guide, type LectureSection } from '@/lib/guide-schema';
import { env } from '../env';
import { assertUnderCap, costOf, recordSpend, SpendCapError } from '../guard/spend';
import { getAdapter } from '../llm';
import { LlmError, type LlmUsage } from '../llm/adapter';
import { finishJob } from '../jobs/store';
import type { Job, LectureStage } from '../jobs/types';
import { combinePrompt, systemPrompt } from '../prompts';
import { buildCombinedGuide, buildSingleGuide, fallbackCombine } from './assemble';
import { runLecture } from './generateLecture';
import { callLlm } from './llmCall';
import { postprocessLecture } from './postprocess';

/** Lectures generated in parallel within one job. */
const LECTURE_CONCURRENCY = 2;

function updateJobStage(job: Job) {
  const stages = job.progress.lectures.map((l) => l.stage);
  if (stages.some((s) => s === 'generating' || s === 'waiting')) job.status = 'generating';
  else if (stages.some((s) => s === 'verifying')) job.status = 'verifying';
}

export function friendlyError(err: unknown): string {
  if (err instanceof SpendCapError) return err.message;
  const raw = RetryError.isInstance(err) ? err.lastError : err;
  if (raw instanceof SpendCapError) return raw.message;
  const e = raw as { name?: string; message?: string; statusCode?: number };
  if (e?.statusCode === 401 || e?.statusCode === 403) return 'The AI provider rejected the API key. Check the server configuration.';
  if (e?.statusCode === 429) return 'The AI provider is rate-limiting requests right now. Try again in a few minutes.';
  if (e?.statusCode === 413) return 'This PDF is too large for the AI provider. Try splitting it into smaller files.';
  if (e?.statusCode && e.statusCode >= 500) return 'The AI provider had a server error. Try again in a few minutes.';
  if (e?.name === 'LlmError' && e.message) return e.message;
  if (e?.name === 'TimeoutError' || /timed? ?out/i.test(e?.message ?? '')) return 'The AI provider stopped responding. Try again.';
  return e?.message ? `Generation failed: ${e.message}` : 'Generation failed.';
}

export async function runJob(job: Job): Promise<void> {
  const signal = job.abort.signal;
  job.startedAt = Date.now();
  const lectureQueue = new PQueue({ concurrency: LECTURE_CONCURRENCY });

  try {
    const adapter = getAdapter();
    const cfg = job.genConfig;
    const verifyModel = env().LLM_VERIFY_MODEL;

    const onUsage = (u: LlmUsage) => {
      const cost = costOf(u);
      job.usage.inputTokens += u.inputTokens;
      job.usage.outputTokens += u.outputTokens;
      job.usage.cachedInputTokens += u.cachedInputTokens ?? 0;
      job.usage.costUsd += cost;
      recordSpend(cost, job.id);
    };
    const checkpoint = () => {
      if (signal.aborted) throw signal.reason ?? new Error('canceled');
      assertUnderCap();
    };
    const setStage = (i: number, stage: LectureStage, error?: string) => {
      job.progress.lectures[i].stage = stage;
      if (error) job.progress.lectures[i].error = error;
      updateJobStage(job);
    };

    job.status = 'generating';
    const files = job.files;
    const sections: Array<LectureSection | undefined> = new Array(files.length);
    const failures: Array<{ name: string; reason: string }> = [];

    // allSettled: one lecture's failure (or the spend cap) never leaves the
    // other lecture running against a job that has already finished.
    await Promise.allSettled(
      files.map((file, i) =>
        lectureQueue.add(async () => {
          try {
            checkpoint();
            const draft = await runLecture({
              adapter,
              cfg,
              file,
              lectureIndex: i,
              lectureCount: files.length,
              cacheKeyBase: `${job.id}:${i}`,
              verifyModel,
              signal,
              hooks: { onStage: (s) => setStage(i, s), onUsage, checkpoint },
            });
            sections[i] = postprocessLecture(draft, { cfg, seedKey: `${job.id}:${i}`, sourceName: file.name });
            setStage(i, 'done');
          } catch (err) {
            if (signal.aborted) throw err;
            console.error(`[job ${job.id}] lecture ${i} failed`, err);
            const reason = friendlyError(err);
            setStage(i, 'error', reason);
            failures.push({ name: file.name, reason });
          }
        }),
      ),
    );
    if (signal.aborted) throw signal.reason ?? new Error('canceled');

    const done = sections.filter((s): s is LectureSection => s !== undefined);
    if (done.length === 0) {
      throw new LlmError(failures[0]?.reason ?? 'Every lecture failed.');
    }

    let guides: Guide[];
    if (cfg.mode === 'perFile' || done.length === 1) {
      guides = done.map((s) => buildSingleGuide(s, cfg, adapter.model));
    } else if (cfg.output === 'quiz') {
      // Quiz-only: no cover table, so titles are deterministic (no combine call).
      guides = [buildCombinedGuide(done, fallbackCombine(done, cfg), cfg, adapter.model)];
    } else {
      job.status = 'combining';
      let combine: CombineDraft;
      try {
        checkpoint();
        combine = await callLlm(
          adapter,
          {
            task: 'combine',
            meta: { lectureCount: done.length },
            system: systemPrompt(cfg),
            parts: [
              {
                type: 'text',
                text: combinePrompt({
                  lectureCount: done.length,
                  mcqTotal: done.reduce((n, l) => n + l.mcqs.length, 0),
                  courseLabel: cfg.courseLabel,
                  coverSummary: cfg.sections.coverSummary,
                  // Strip MCQs: the combine call doesn't need them and they are most of the tokens.
                  sectionsJson: JSON.stringify(done.map(({ mcqs: _m, ...rest }) => rest)),
                }),
              },
            ],
            schema: CombineDraftSchema,
            maxOutputTokens: 4000,
            signal,
          },
          onUsage,
        );
      } catch (err) {
        if (signal.aborted) throw err;
        // Keep the paid-for lectures: fall back to deterministic titles.
        console.error(`[job ${job.id}] combine failed; using fallback titles`, err);
        combine = fallbackCombine(done, cfg);
      }
      guides = [buildCombinedGuide(done, combine, cfg, adapter.model)];
    }
    if (failures.length) {
      for (const gd of guides) {
        for (const f of failures) {
          gd.notes.push({ type: 'unreadable', text: `Not included: "${f.name}" (${f.reason})` });
        }
      }
    }
    job.guides = guides;
    finishJob(job, 'done');
  } catch (err) {
    const wasAborted = signal.aborted;
    // Stop anything still running for this job before marking it finished.
    if (!wasAborted) job.abort.abort(err);
    lectureQueue.clear();
    await lectureQueue.onIdle().catch(() => {});
    if (wasAborted) {
      const reason = signal.reason instanceof Error ? signal.reason.message : 'Canceled.';
      if (/canceled by user/i.test(reason)) finishJob(job, 'canceled', 'Canceled.');
      else finishJob(job, 'error', `Stopped: ${reason}.`);
      return;
    }
    console.error(`[job ${job.id}] failed`, err);
    finishJob(job, 'error', friendlyError(err));
  }
}
