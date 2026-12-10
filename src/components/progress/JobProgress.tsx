'use client';

import { useEffect, useState } from 'react';
import type { JobView } from '@/lib/api';

const STAGE_LABEL: Record<string, string> = {
  waiting: 'Waiting',
  generating: 'Writing the guide',
  verifying: 'Double-checking facts',
  done: 'Done',
  error: 'Failed',
};

const JOB_LABEL: Record<string, string> = {
  queued: 'Waiting for a free slot',
  inspecting: 'Reading your PDFs',
  generating: 'Writing the guide',
  verifying: 'Double-checking numbers, doses, and answers',
  combining: 'Building the cover table and titles',
  rendering: 'Rendering',
};

function elapsed(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function StageDot({ stage }: { stage: string }) {
  const cls =
    stage === 'done'
      ? 'bg-green-500'
      : stage === 'error'
        ? 'bg-red-500'
        : stage === 'waiting'
          ? 'bg-gray-300'
          : 'bg-brand-500 animate-pulse';
  return <span aria-hidden className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${cls}`} />;
}

export function JobProgress({ job, onCancel, canceling }: { job: JobView; onCancel: () => void; canceling: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const start = job.startedAt ?? job.createdAt;
  return (
    <div className="rounded-xl border border-gray-200 bg-surface p-5" data-testid="job-progress">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-gray-900">
            {(job.output === 'quiz' && job.status === 'generating' ? 'Writing questions' : JOB_LABEL[job.status]) ?? job.status}…
          </h1>
          <p className="mt-0.5 text-sm text-gray-500">
            {job.status === 'queued' && job.queuePosition ? `Position ${job.queuePosition} in line. ` : ''}
            Elapsed {elapsed(now - start)}. This usually takes a few minutes; you can leave this tab open.
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          disabled={canceling}
          className="shrink-0 rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50"
        >
          {canceling ? 'Canceling…' : 'Cancel'}
        </button>
      </div>
      <ul className="mt-4 space-y-2">
        {job.progress.lectures.map((l, i) => (
          <li key={i} className="flex items-center gap-3 text-sm" data-testid="lecture-progress">
            <StageDot stage={l.stage} />
            <span className="min-w-0 flex-1 truncate" title={l.name}>
              <span className="mr-1 text-xs font-semibold text-brand-700">{i + 1}</span>
              {l.name}
              <span className="ml-1 text-xs text-gray-400">({l.pages} pp)</span>
            </span>
            <span className={`shrink-0 text-xs ${l.stage === 'error' ? 'text-red-700' : 'text-gray-500'}`}>
              {l.stage === 'error' && l.error ? l.error : STAGE_LABEL[l.stage]}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
