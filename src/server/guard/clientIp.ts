import { headers } from 'next/headers';
import { env } from '../env';

/**
 * Client IP: first X-Forwarded-For value when TRUST_PROXY=true (Traefik on
 * Dokploy), else X-Real-IP, else a constant (Next route handlers do not expose
 * the socket address).
 */
export function clientIpFrom(h: Headers, trustProxy: boolean): string {
  if (trustProxy) {
    const xff = h.get('x-forwarded-for');
    if (xff) {
      const first = xff.split(',')[0]?.trim();
      if (first) return first;
    }
    const real = h.get('x-real-ip');
    if (real) return real.trim();
  }
  return 'local';
}

export async function clientIp(): Promise<string> {
  return clientIpFrom(await headers(), env().TRUST_PROXY);
}
