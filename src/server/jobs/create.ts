import { DEPTH_PRESETS, GenerationConfigSchema } from '@/lib/config';
import { env } from '../env';
import { rateCheck, rateHit } from '../guard/rateLimit';
import { estimateCost, reserveSpend, spendRemaining } from '../guard/spend';
import { ensureModelInfo } from '../modelInfo';
import { ensurePricing } from '../pricing';
import { apiError, minutesText } from '../http/errors';
import { inspectPdf, PdfInputError } from '../pdf/inspect';
import { enqueue, hasCapacity } from './queue';
import { allJobs, createJob } from './store';
import { isTerminal, type JobFile } from './types';

const MB = 1024 * 1024;

export function activeJobForIp(ip: string) {
  return allJobs().find((j) => j.ip === ip && !isTerminal(j.status));
}

const tooBusy = () =>
  apiError(503, 'busy', 'The server is busy with other study guides right now. Try again in a few minutes.');
const alreadyRunning = () =>
  apiError(429, 'rate_limited', 'You already have a study guide in progress. Wait for it to finish (or cancel it) first.');

// IPs with an upload being parsed right now. Reserved synchronously so two
// simultaneous requests from one IP can't both pass the one-job-per-IP check.
const g = globalThis as unknown as { __studysweetUploading?: Set<string> };
const uploading: Set<string> = (g.__studysweetUploading ??= new Set());

/** Validate an upload, run the guards, create + enqueue the job. Returns a Response. */
export async function handleCreateJob(request: Request, ip: string, ownerHash: string): Promise<Response> {
  if (uploading.has(ip) || activeJobForIp(ip)) return alreadyRunning();
  uploading.add(ip);
  try {
    return await createJobGuarded(request, ip, ownerHash);
  } finally {
    uploading.delete(ip);
  }
}

async function createJobGuarded(request: Request, ip: string, ownerHash: string): Promise<Response> {
  const e = env();

  if (!hasCapacity()) return tooBusy();
  if (!(await ensurePricing())) {
    return apiError(503, 'busy', 'The service is still starting up (loading model prices). Try again in a minute.');
  }
  await ensureModelInfo();
  const rate = rateCheck(`jobs:${ip}`, e.JOBS_PER_IP_PER_HOUR);
  if (!rate.allowed) {
    return apiError(
      429,
      'rate_limited',
      `You've reached the limit of ${e.JOBS_PER_IP_PER_HOUR} study guides per hour. Try again in ${minutesText(rate.retryAfterMs)}.`,
      { 'Retry-After': String(Math.ceil(rate.retryAfterMs / 1000)) },
    );
  }

  // Reject oversized bodies before buffering them (multipart overhead allowance: 1 MB).
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > e.MAX_TOTAL_MB * MB + MB) {
    return apiError(413, 'too_large', `The upload is larger than the ${e.MAX_TOTAL_MB} MB limit.`);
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
      const inspection = await inspectPdf(f.name, bytes, e.MAX_PAGES_PER_FILE);
      files.push({ name: f.name, bytes, pages: inspection.pages, inspection });
    } catch (err) {
      if (err instanceof PdfInputError) {
        if (err.code === 'not_pdf') return apiError(415, 'not_pdf', `${err.message} Only PDF files are supported.`);
        if (err.code === 'encrypted') return apiError(400, 'encrypted', err.message);
        if (err.code === 'too_many_pages') return apiError(413, 'too_large', err.message);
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
    // Quiz-only writes only questions: roughly 300 output tokens each plus objectives/notes.
    maxOutputTokens: cfg.output === 'quiz' ? cfg.mcqsPerLecture * 300 + 1500 : DEPTH_PRESETS[cfg.depth].expectedOutputTokens,
  });
  if (estimateUsd > spendRemaining()) {
    return apiError(
      429,
      'spend_cap',
      "This study guide is larger than what's left of today's generation budget. Try fewer or shorter PDFs, turn off the verify pass, or try again tomorrow (UTC).",
    );
  }

  // Re-check every guard with no await between the check and createJob():
  // other requests may have been accepted while this upload was parsed.
  if (!hasCapacity()) return tooBusy();
  if (activeJobForIp(ip)) return alreadyRunning();
  const rate2 = rateCheck(`jobs:${ip}`, e.JOBS_PER_IP_PER_HOUR);
  if (!rate2.allowed) {
    return apiError(429, 'rate_limited', `You've reached the limit of ${e.JOBS_PER_IP_PER_HOUR} study guides per hour. Try again in ${minutesText(rate2.retryAfterMs)}.`);
  }
  if (estimateUsd > spendRemaining()) {
    return apiError(429, 'spend_cap', "Today's generation budget is nearly used up. Try again tomorrow (UTC).");
  }

  const job = createJob({
    ip,
    ownerHash,
    files,
    genConfig: cfg,
    estimateUsd,
    progress: { lectures: files.map((f) => ({ name: f.name, pages: f.pages, stage: 'waiting' as const })) },
  });
  rateHit(`jobs:${ip}`);
  reserveSpend(job.id, estimateUsd);
  enqueue(job);
  return Response.json({ jobId: job.id, estimateUsd }, { status: 202 });
}
