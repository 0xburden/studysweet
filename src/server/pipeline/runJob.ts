import PQueue from 'p-queue';
import { CombineDraftSchema, type CombineDraft, type Guide, type LectureSection } from '@/lib/guide-schema';
import { env } from '../env';
import { assertUnderCap, costOf, recordSpend, SpendCapError } from '../guard/spend';
import { getAdapter } from '../llm';
import type { LlmUsage } from '../llm/adapter';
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

function friendlyError(err: unknown): string {
  if (err instanceof SpendCapError) return err.message;
  const e = err as { name?: string; message?: string; statusCode?: number };
  if (e?.statusCode === 401 || e?.statusCode === 403) return 'The AI provider rejected the API key. Check the server configuration.';
  if (e?.statusCode === 429) return 'The AI provider is rate-limiting requests right now. Try again in a few minutes.';
  if (e?.statusCode && e.statusCode >= 500) return 'The AI provider had a server error. Try again in a few minutes.';
  if (e?.name === 'LlmError' && e.message) return e.message;
  return e?.message ? `Generation failed: ${e.message}` : 'Generation failed.';
}

export async function runJob(job: Job): Promise<void> {
  const adapter = getAdapter();
  const cfg = job.genConfig;
  const signal = job.abort.signal;
  job.startedAt = Date.now();

  const onUsage = (u: LlmUsage) => {
    const cost = costOf(u);
    job.usage.inputTokens += u.inputTokens;
    job.usage.outputTokens += u.outputTokens;
    job.usage.cachedInputTokens += u.cachedInputTokens ?? 0;
    job.usage.costUsd += cost;
    recordSpend(cost);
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

  try {
    job.status = 'generating';
    const files = job.files;
    const sections: Array<LectureSection | undefined> = new Array(files.length);
    const failures: string[] = [];
    const queue = new PQueue({ concurrency: LECTURE_CONCURRENCY });

    await Promise.all(
      files.map((file, i) =>
        queue.add(async () => {
          checkpoint();
          try {
            const draft = await runLecture({
              adapter,
              cfg,
              file,
              lectureIndex: i,
              lectureCount: files.length,
              cacheKeyBase: `${job.id}:${i}`,
              verifyModel: env().LLM_VERIFY_MODEL,
              signal,
              hooks: { onStage: (s) => setStage(i, s), onUsage, checkpoint },
            });
            sections[i] = postprocessLecture(draft, { cfg, seedKey: `${job.id}:${i}`, sourceName: file.name });
            setStage(i, 'done');
          } catch (err) {
            if (signal.aborted || err instanceof SpendCapError) throw err;
            console.error(`[job ${job.id}] lecture ${i} failed`, err);
            setStage(i, 'error', friendlyError(err));
            failures.push(file.name);
          }
        }),
      ),
    );

    const done = sections.filter((s): s is LectureSection => s !== undefined);
    if (done.length === 0) throw new Error(job.progress.lectures.find((l) => l.error)?.error ?? 'Every lecture failed.');

    let guides: Guide[];
    if (cfg.mode === 'perFile' || done.length === 1) {
      guides = done.map((s) => buildSingleGuide(s, cfg, adapter.model));
    } else {
      job.status = 'combining';
      checkpoint();
      let combine: CombineDraft;
      try {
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
        if (signal.aborted || err instanceof SpendCapError) throw err;
        console.error(`[job ${job.id}] combine failed; using fallback titles`, err);
        combine = fallbackCombine(done, cfg);
      }
      guides = [buildCombinedGuide(done, combine, cfg, adapter.model)];
    }
    if (failures.length) {
      for (const gd of guides) {
        gd.notes.push({
          type: 'unreadable',
          text: `Not included (generation failed): ${failures.join(', ')}.`,
        });
      }
    }
    job.guides = guides;
    finishJob(job, 'done');
  } catch (err) {
    if (signal.aborted) {
      finishJob(job, 'canceled', 'Canceled.');
      return;
    }
    console.error(`[job ${job.id}] failed`, err);
    finishJob(job, 'error', friendlyError(err));
  }
}
