import { randomUUID } from 'node:crypto';
import { PracticeRequestSchema } from '@/lib/practice';
import { env } from '../env';
import { rateCheck, rateHit } from '../guard/rateLimit';
import { assertUnderCap, costOf, estimateTokensCost, recordSpend, releaseSpend, reserveSpend, spendRemaining, SpendCapError } from '../guard/spend';
import { BodyTimeoutError, readCapped } from '../http/body';
import { apiError, minutesText } from '../http/errors';
import { getAdapter } from '../llm';
import type { LlmUsage } from '../llm/adapter';
import { ensureModelInfo } from '../modelInfo';
import { friendlyError } from '../pipeline/runJob';
import { ensurePricing } from '../pricing';
import { runPractice, spareCount, TOKENS_PER_QUESTION } from './runPractice';

/** ~120k characters of reference + 250 seen questions, with room for multi-byte scripts. */
const MAX_BODY_BYTES = 1024 * 1024;
const BODY_DEADLINE_MS = 15_000;
/** Practice requests running at once (server-wide); each is two short text-only calls. */
const MAX_IN_FLIGHT = 4;

const g = globalThis as unknown as { __studysweetPractice?: Set<string> };
const inFlight: Set<string> = (g.__studysweetPractice ??= new Set());

/**
 * POST /api/practice. Stateless: the request carries the study text and the
 * already-seen questions; nothing is stored. Rate-limited per IP, one
 * request at a time per IP, and charged against the daily spend cap.
 */
export async function handlePractice(request: Request, ip: string): Promise<Response> {
  const e = env();
  const rate = rateCheck(`practice:${ip}`, e.PRACTICE_PER_IP_PER_HOUR);
  if (!rate.allowed) {
    return apiError(
      429,
      'rate_limited',
      `You've reached the limit of ${e.PRACTICE_PER_IP_PER_HOUR} new practice sets per hour. Try again in ${minutesText(rate.retryAfterMs)}, or use questions you haven't answered yet.`,
      { 'Retry-After': String(Math.ceil(rate.retryAfterMs / 1000)) },
    );
  }

  // Read and validate the body before taking a slot, so slow or bad requests can't hold one.
  let text: string | null;
  try {
    text = await readCapped(request, MAX_BODY_BYTES, BODY_DEADLINE_MS);
  } catch (err) {
    if (err instanceof BodyTimeoutError) return apiError(400, 'invalid', 'The request took too long to arrive. Try again.');
    throw err;
  }
  if (text === null) return apiError(413, 'too_large', 'That request is too large.');
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return apiError(400, 'invalid', 'The request body is not valid JSON.');
  }
  const parsed = PracticeRequestSchema.safeParse(json);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return apiError(400, 'invalid', `Invalid practice request (${first?.path.join('.') || 'body'}: ${first?.message}).`);
  }
  const req = parsed.data;

  if (inFlight.has(ip)) return apiError(429, 'rate_limited', 'You already have a practice set being written. Wait for it to finish.');
  if (inFlight.size >= MAX_IN_FLIGHT) return apiError(503, 'busy', 'The server is busy right now. Try again in a minute.');
  inFlight.add(ip);
  const reservation = `practice:${randomUUID()}`;
  try {
    if (!(await ensurePricing())) return apiError(503, 'busy', 'The service is still starting up. Try again in a minute.');
    await ensureModelInfo();
    const total = req.targets.reduce((n, t) => n + t.count, 0);
    const inputChars = req.lectures.reduce((n, l) => n + l.reference.length, 0) + req.avoid.reduce((n, a) => n + a.stem.length + a.answer.length, 0);
    // Generate + verify both read the material; verify also reads the new questions.
    const estimateUsd = estimateTokensCost({
      inputTokens: (inputChars / 3.5) * 2 + 3000,
      outputTokens: (total + spareCount(total)) * TOKENS_PER_QUESTION * 1.6,
    });
    if (estimateUsd > spendRemaining()) {
      return apiError(429, 'spend_cap', "Today's generation budget is used up. Practice with questions you haven't answered yet, or try again tomorrow (UTC).");
    }
    rateHit(`practice:${ip}`);
    reserveSpend(reservation, estimateUsd);

    const adapter = getAdapter();
    const onUsage = (u: LlmUsage) => recordSpend(costOf(u), reservation);
    try {
      assertUnderCap();
      const result = await runPractice(req, {
        adapter,
        onUsage,
        signal: request.signal,
        verifyModel: e.LLM_VERIFY_MODEL,
        seedKey: reservation,
      });
      if (result.questions.length === 0) {
        return apiError(502, 'not_ready', 'No new questions passed the quality checks this time. Try again, or pick different objectives.');
      }
      return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
    } catch (err) {
      if (request.signal.aborted) return apiError(400, 'invalid', 'Canceled.');
      if (err instanceof SpendCapError) return apiError(429, 'spend_cap', err.message);
      console.error('[practice] failed', err);
      return apiError(502, 'not_ready', friendlyError(err));
    }
  } finally {
    releaseSpend(reservation);
    inFlight.delete(ip);
  }
}
