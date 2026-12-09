import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../env';

const TTL_MS = 2 * 60 * 1000;

function sign(payload: string): string {
  return createHmac('sha256', env().RENDER_SECRET).update(payload).digest('base64url');
}

/** Short-lived HMAC token gating /print/:id so the print route isn't publicly useful. */
export function mintPrintToken(docId: string, now = Date.now()): string {
  const exp = now + TTL_MS;
  return `${exp}.${sign(`${docId}.${exp}`)}`;
}

export function verifyPrintToken(docId: string, token: string | undefined, now = Date.now()): boolean {
  if (!token) return false;
  const [expStr, sig] = token.split('.');
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < now || !sig) return false;
  const expected = Buffer.from(sign(`${docId}.${exp}`));
  const got = Buffer.from(sig);
  return expected.length === got.length && timingSafeEqual(expected, got);
}
