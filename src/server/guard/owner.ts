import { createHash, randomBytes } from 'node:crypto';
import { cookies, headers } from 'next/headers';

const NAME = 'ss_owner';

export const hashOwner = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * A random per-browser token in an httpOnly cookie. Jobs remember its hash so
 * only the browser that started a job can cancel it or see it as "in progress"
 * (other people behind the same NAT/IP can't). Reading a job still works with
 * its unguessable id alone, so links keep working.
 */
export async function getOwner(): Promise<{ token: string; hash: string; isNew: boolean }> {
  const existing = (await cookies()).get(NAME)?.value;
  if (existing && /^[A-Za-z0-9_-]{24,64}$/.test(existing)) return { token: existing, hash: hashOwner(existing), isNew: false };
  const token = randomBytes(24).toString('base64url');
  return { token, hash: hashOwner(token), isNew: true };
}

export async function currentOwnerHash(): Promise<string | null> {
  const t = (await cookies()).get(NAME)?.value;
  return t ? hashOwner(t) : null;
}

export async function setOwnerCookie(token: string) {
  const h = await headers();
  const secure = h.get('x-forwarded-proto') === 'https';
  (await cookies()).set(NAME, token, { httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: 60 * 60 * 24 * 30 });
}
