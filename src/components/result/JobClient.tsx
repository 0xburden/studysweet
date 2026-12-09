'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { ApiError, cancelJob, fetchJob } from '@/lib/api';
import type { RenderConfig } from '@/lib/config';
import { JobProgress } from '../progress/JobProgress';
import { ResultView } from './ResultView';

const TERMINAL = ['done', 'error', 'canceled'];

export function JobClient({ id, initialRender }: { id: string; initialRender: RenderConfig }) {
  const q = useQuery({
    queryKey: ['job', id],
    queryFn: () => fetchJob(id),
    refetchInterval: (query) => {
      if (query.state.error) return false;
      const s = query.state.data?.status;
      return s && TERMINAL.includes(s) ? false : 1500;
    },
  });
  const cancel = useMutation({ mutationFn: () => cancelJob(id), onSuccess: () => q.refetch() });

  if (q.isPending) {
    return <div className="mx-auto max-w-2xl px-4 py-10 text-sm text-gray-500">Loading…</div>;
  }
  if (q.error) {
    const expired = q.error instanceof ApiError && q.error.status === 404;
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center" data-testid="job-missing">
        <h1 className="text-xl font-bold text-brand-700">{expired ? 'This guide is no longer here' : 'Something went wrong'}</h1>
        <p className="mt-2 text-sm text-gray-600">
          {expired
            ? 'This guide expired or the server restarted. Generate it again, or open a saved .json.'
            : (q.error as Error).message}
        </p>
        <Link href="/" className="mt-5 inline-block rounded-md bg-brand-500 px-4 py-2 text-sm font-semibold text-white">
          Back to the start
        </Link>
      </div>
    );
  }
  const job = q.data;
  if (job.status === 'done' && job.guides) {
    return <ResultView guides={job.guides} source={{ kind: 'job', id, expiresAt: job.expiresAt, usage: job.usage }} initialRender={initialRender} />;
  }
  if (job.status === 'error' || job.status === 'canceled') {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center" data-testid="job-failed">
        <h1 className="text-xl font-bold text-brand-700">{job.status === 'canceled' ? 'Canceled' : 'The guide could not be made'}</h1>
        {job.status === 'error' ? <p className="mt-2 text-sm text-gray-700">{job.error}</p> : null}
        <Link href="/" className="mt-5 inline-block rounded-md bg-brand-500 px-4 py-2 text-sm font-semibold text-white">
          Start over
        </Link>
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <JobProgress job={job} onCancel={() => cancel.mutate()} canceling={cancel.isPending} />
      {cancel.error ? <p className="mt-2 text-sm text-red-700">{(cancel.error as Error).message}</p> : null}
    </div>
  );
}
