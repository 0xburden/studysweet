import { customAlphabet } from 'nanoid';
import { env } from '../env';
import { sweepRateLimits } from '../guard/rateLimit';
import { releaseSpend } from '../guard/spend';
import { isTerminal, type Job, type JobView } from './types';

// nanoid(12) over an unambiguous alphabet: unguessable, URL-safe.
const newId = customAlphabet('23456789abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ', 12);

const MAX_AGE_MS = 6 * 60 * 60 * 1000;
const SWEEP_MS = 5 * 60 * 1000;

type StoreState = { jobs: Map<string, Job>; sweeper?: ReturnType<typeof setInterval> };
const g = globalThis as unknown as { __studysweetJobs?: StoreState };
const state: StoreState = (g.__studysweetJobs ??= { jobs: new Map() });

export function ttlMs(): number {
  return env().JOB_TTL_MINUTES * 60 * 1000;
}

export function sweep(now = Date.now()): number {
  let removed = 0;
  for (const [id, job] of state.jobs) {
    const expired = job.finishedAt !== undefined && now - job.finishedAt > ttlMs();
    const tooOld = now - job.createdAt > MAX_AGE_MS;
    if (expired || tooOld) {
      if (!isTerminal(job.status)) job.abort.abort(new Error('Job expired'));
      state.jobs.delete(id);
      removed++;
    }
  }
  return removed;
}

function ensureSweeper() {
  if (state.sweeper) return;
  state.sweeper = setInterval(() => {
    sweep();
    sweepRateLimits();
  }, SWEEP_MS);
  state.sweeper.unref?.();
}

export function createJob(init: Omit<Job, 'id' | 'createdAt' | 'status' | 'pdfCache' | 'usage' | 'abort'>): Job {
  ensureSweeper();
  const job: Job = {
    ...init,
    id: newId(),
    createdAt: Date.now(),
    status: 'queued',
    pdfCache: new Map(),
    usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, costUsd: 0 },
    abort: new AbortController(),
  };
  state.jobs.set(job.id, job);
  return job;
}

export function getJob(id: string): Job | undefined {
  const job = state.jobs.get(id);
  if (!job) return undefined;
  if (job.finishedAt !== undefined && Date.now() - job.finishedAt > ttlMs()) {
    state.jobs.delete(id);
    return undefined;
  }
  return job;
}

export function allJobs(): Job[] {
  return [...state.jobs.values()];
}

export function deleteJob(id: string) {
  state.jobs.delete(id);
}

export function finishJob(job: Job, status: 'done' | 'error' | 'canceled', error?: string) {
  job.status = status;
  job.finishedAt = Date.now();
  if (error) job.error = error;
  job.files = []; // free uploaded bytes
  releaseSpend(job.id);
}

export function toView(job: Job, queuePosition: number | null): JobView {
  return {
    id: job.id,
    status: job.status,
    createdAt: job.createdAt,
    startedAt: job.startedAt ?? null,
    finishedAt: job.finishedAt ?? null,
    progress: job.progress,
    usage: job.usage,
    estimateUsd: job.estimateUsd,
    queuePosition,
    guides: job.status === 'done' ? (job.guides ?? null) : null,
    error: job.error ?? null,
    expiresAt: job.finishedAt !== undefined ? job.finishedAt + ttlMs() : null,
    output: job.genConfig.output,
  };
}
