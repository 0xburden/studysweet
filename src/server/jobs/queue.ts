import PQueue from 'p-queue';
import { env } from '../env';
import { runJob } from '../pipeline/runJob';
import { finishJob } from './store';
import { isTerminal, type Job } from './types';

type QueueState = { queue?: PQueue; waiting: string[]; running: Set<string>; accepting: boolean };
const g = globalThis as unknown as { __studysweetQueue?: QueueState };
const state: QueueState = (g.__studysweetQueue ??= { waiting: [], running: new Set(), accepting: true });

function queue(): PQueue {
  return (state.queue ??= new PQueue({ concurrency: env().MAX_CONCURRENT_JOBS }));
}

export function queueStats() {
  return { running: state.running.size, waiting: state.waiting.length, accepting: state.accepting };
}

/** True when a new job can be accepted (running slots or queue room left). */
export function hasCapacity(): boolean {
  const e = env();
  return state.accepting && (state.running.size < e.MAX_CONCURRENT_JOBS || state.waiting.length < e.MAX_QUEUED_JOBS);
}

export function queuePosition(id: string): number | null {
  const i = state.waiting.indexOf(id);
  return i === -1 ? null : i + 1;
}

export function enqueue(job: Job) {
  state.waiting.push(job.id);
  queue()
    .add(async () => {
      state.waiting = state.waiting.filter((x) => x !== job.id);
      if (job.abort.signal.aborted) return; // canceled while waiting
      state.running.add(job.id);
      try {
        await runJob(job);
      } finally {
        state.running.delete(job.id);
      }
    })
    .catch((err) => {
      console.error(`[queue] job ${job.id} crashed`, err);
      if (!isTerminal(job.status)) finishJob(job, 'error', 'Generation failed unexpectedly. Try again.');
    });
}

/** Cancel a queued or running job. */
export function cancelJob(job: Job) {
  job.abort.abort(new Error('Canceled by user'));
  if (state.waiting.includes(job.id)) {
    state.waiting = state.waiting.filter((x) => x !== job.id);
    finishJob(job, 'canceled', 'Canceled.');
  }
}

export function stopAccepting() {
  state.accepting = false;
}
