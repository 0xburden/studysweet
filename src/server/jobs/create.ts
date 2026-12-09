import { DEPTH_PRESETS, GenerationConfigSchema } from '@/lib/config';
import { env } from '../env';
import { rateCheck, rateHit } from '../guard/rateLimit';
import { estimateCost, spendRemaining } from '../guard/spend';
import { apiError, minutesText } from '../http/errors';
import { inspectPdf, PdfInputError } from '../pdf/inspect';
import { enqueue, hasCapacity } from './queue';
import { allJobs, createJob } from './store';
import { isTerminal, type JobFile } from './types';

const MB = 1024 * 1024;

export function activeJobForIp(ip: string) {
  return allJobs().find((j) => j.ip === ip && !isTerminal(j.status));
}

/** Validate an upload, run the guards, create + enqueue the job. Returns a Response. */
export async function handleCreateJob(request: Request, ip: string): Promise<Response> {
  const e = env();

  if (!hasCapacity()) {
    return apiError(503, 'busy', 'The server is busy with other study guides right now. Try again in a few minutes.');
  }
  if (activeJobForIp(ip)) {
    return apiError(429, 'rate_limited', 'You already have a study guide in progress. Wait for it to finish (or cancel it) first.');
  }
  const rate = rateCheck(`jobs:${ip}`, e.JOBS_PER_IP_PER_HOUR);
  if (!rate.allowed) {
    return apiError(
      429,
      'rate_limited',
      `You've reached the limit of ${e.JOBS_PER_IP_PER_HOUR} study guides per hour. Try again in ${minutesText(rate.retryAfterMs)}.`,
      { 'Retry-After': String(Math.ceil(rate.retryAfterMs / 1000)) },
    );
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return apiError(400, 'invalid', 'The upload could not be read. Try again.');
  }

  let configJson: unknown = {};
  const rawConfig = form.get('config');
  if (typeof rawConfig === 'string' && rawConfig.trim()) {
    try {
      configJson = JSON.parse(rawConfig);
    } catch {
      return apiError(400, 'invalid', 'The options could not be read (invalid JSON).');
    }
  }
  const cfgParsed = GenerationConfigSchema.safeParse(configJson);
  if (!cfgParsed.success) {
    const first = cfgParsed.error.issues[0];
    return apiError(400, 'invalid', `Invalid option "${first?.path.join('.')}": ${first?.message}`);
  }
  const cfg = cfgParsed.data;

  const uploads = [...form.getAll('files'), ...form.getAll('files[]')].filter((f): f is File => f instanceof File);
  if (uploads.length === 0) return apiError(400, 'invalid', 'Add at least one lecture PDF.');
  if (uploads.length > e.MAX_FILES) {
    return apiError(413, 'too_large', `Too many files: the limit is ${e.MAX_FILES} PDFs per study guide.`);
  }
  let total = 0;
  for (const f of uploads) {
    if (f.size > e.MAX_FILE_MB * MB) {
      return apiError(413, 'too_large', `"${f.name}" is ${(f.size / MB).toFixed(1)} MB; the limit is ${e.MAX_FILE_MB} MB per file.`);
    }
    total += f.size;
  }
  if (total > e.MAX_TOTAL_MB * MB) {
    return apiError(413, 'too_large', `The files add up to ${(total / MB).toFixed(1)} MB; the limit is ${e.MAX_TOTAL_MB} MB in total.`);
  }

  const files: JobFile[] = [];
  for (const f of uploads) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    try {
      const inspection = await inspectPdf(f.name, bytes);
      if (inspection.pages > e.MAX_PAGES_PER_FILE) {
        return apiError(
          413,
          'too_large',
          `"${f.name}" has ${inspection.pages} pages; the limit is ${e.MAX_PAGES_PER_FILE} pages per file. Split it and upload the parts.`,
        );
      }
      files.push({ name: f.name, bytes, pages: inspection.pages, inspection });
    } catch (err) {
      if (err instanceof PdfInputError) {
        if (err.code === 'not_pdf') return apiError(415, 'not_pdf', `${err.message} Only PDF files are supported.`);
        if (err.code === 'encrypted') return apiError(400, 'encrypted', err.message);
        return apiError(400, 'invalid', err.message);
      }
      throw err;
    }
  }

  const pages = files.reduce((n, f) => n + f.pages, 0);
  const estimateUsd = estimateCost({
    pages,
    lectures: files.length,
    verify: cfg.verifyPass,
    maxOutputTokens: DEPTH_PRESETS[cfg.depth].maxOutputTokens,
  });
  if (estimateUsd > spendRemaining()) {
    return apiError(
      429,
      'spend_cap',
      `This study guide would cost about $${estimateUsd.toFixed(2)}, which is more than the $${spendRemaining().toFixed(2)} left in today's budget. Try fewer or shorter PDFs, turn off the verify pass, or try again tomorrow (UTC).`,
    );
  }

  const job = createJob({
    ip,
    files,
    genConfig: cfg,
    estimateUsd,
    progress: { lectures: files.map((f) => ({ name: f.name, pages: f.pages, stage: 'waiting' as const })) },
  });
  rateHit(`jobs:${ip}`);
  enqueue(job);
  return Response.json({ jobId: job.id, estimateUsd }, { status: 202 });
}
