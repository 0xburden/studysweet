import type { GenerationConfig, RenderConfig } from './config';
import { renderConfigToSearchParams } from './config';
import type { Guide } from './guide-schema';
import type { JobView } from '@/server/jobs/types';

export type { JobView };

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function parseError(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as { error?: { code?: string; message?: string } };
    return new ApiError(res.status, body.error?.code ?? 'error', body.error?.message ?? `Request failed (${res.status}).`);
  } catch {
    return new ApiError(res.status, 'error', `Request failed (${res.status}).`);
  }
}

export type Limits = {
  jobsRemainingThisHour: number;
  spendRemainingTodayUsd: number;
  maxFiles: number;
  maxFileMb: number;
  maxTotalMb: number;
  maxPagesPerFile: number;
  activeJobId: string | null;
  otherJobInProgress: boolean;
  provider: string;
};

export async function fetchLimits(): Promise<Limits> {
  const res = await fetch('/api/limits', { cache: 'no-store' });
  if (!res.ok) throw await parseError(res);
  return res.json();
}

export async function createJob(files: File[], config: GenerationConfig): Promise<{ jobId: string; estimateUsd: number }> {
  const fd = new FormData();
  for (const f of files) fd.append('files', f, f.name);
  fd.append('config', JSON.stringify(config));
  const res = await fetch('/api/jobs', { method: 'POST', body: fd });
  if (!res.ok) throw await parseError(res);
  return res.json();
}

export async function fetchJob(id: string): Promise<JobView> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(id)}`, { cache: 'no-store' });
  if (!res.ok) throw await parseError(res);
  return res.json();
}

export async function cancelJob(id: string): Promise<void> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!res.ok && res.status !== 404) throw await parseError(res);
}

export function jobPdfUrl(id: string, guideIndex: number, render: RenderConfig): string {
  const qs = renderConfigToSearchParams(render);
  qs.set('guide', String(guideIndex));
  return `/api/jobs/${encodeURIComponent(id)}/pdf?${qs}`;
}

/** Download a Blob/Response as a file. */
export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function filenameFrom(res: Response, fallback: string): string {
  const cd = res.headers.get('Content-Disposition') ?? '';
  const m = /filename="([^"]+)"/.exec(cd);
  return m?.[1] ?? fallback;
}

export async function downloadJobPdf(id: string, guideIndex: number, render: RenderConfig) {
  const res = await fetch(jobPdfUrl(id, guideIndex, render));
  if (!res.ok) throw await parseError(res);
  saveBlob(await res.blob(), filenameFrom(res, 'Study Guide.pdf'));
}

export async function downloadSavedPdf(guides: Guide[], guideIndex: number, render: RenderConfig) {
  const res = await fetch('/api/render', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bundle: { version: 1, guides }, guideIndex, render }),
  });
  if (!res.ok) throw await parseError(res);
  saveBlob(await res.blob(), filenameFrom(res, 'Study Guide.pdf'));
}

export function jsonFilename(title: string): string {
  const base = title.replace(/[^A-Za-z0-9 ._-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Study Guide';
  return `${base}.studyguide.json`;
}
