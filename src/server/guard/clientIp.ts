import { headers } from 'next/headers';
import { env } from '../env';

/**
 * Client IP. With TRUST_PROXY=true, X-Forwarded-For is read from the RIGHT:
 * each trusted proxy (Traefik on Dokploy = 1 hop) appends the address it saw,
 * so the entry TRUSTED_PROXY_HOPS from the end is the real client. Left-most
 * entries are client-controlled and are ignored.
 * Without a usable header everyone maps to one bucket ("local").
 */
export function clientIpFrom(h: Headers, trustProxy: boolean, hops = 1): string {
  if (trustProxy) {
    const xff = h.get('x-forwarded-for');
    if (xff) {
      const parts = xff
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const ip = parts[parts.length - hops] ?? parts[0];
      if (ip) return ip;
    }
    const real = h.get('x-real-ip');
    if (real) return real.trim();
  }
  return 'local';
}

export async function clientIp(): Promise<string> {
  const e = env();
  return clientIpFrom(await headers(), e.TRUST_PROXY, e.TRUSTED_PROXY_HOPS);
}
