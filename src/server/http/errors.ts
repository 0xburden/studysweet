import { NextResponse } from 'next/server';

export type ErrorCode =
  | 'invalid'
  | 'forbidden'
  | 'too_large'
  | 'not_pdf'
  | 'encrypted'
  | 'rate_limited'
  | 'spend_cap'
  | 'busy'
  | 'not_found'
  | 'not_ready'
  | 'render_failed'
  | 'config';

/** One JSON error shape everywhere: { error: { code, message } }. Messages are shown verbatim in the UI. */
export function apiError(status: number, code: ErrorCode, message: string, headers?: Record<string, string>) {
  return NextResponse.json({ error: { code, message } }, { status, headers });
}

export function minutesText(ms: number): string {
  const m = Math.max(1, Math.ceil(ms / 60000));
  return `${m} minute${m === 1 ? '' : 's'}`;
}
