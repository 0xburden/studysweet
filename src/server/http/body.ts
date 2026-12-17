export class BodyTimeoutError extends Error {}

/**
 * Read a request body as text, giving up (null) once it exceeds `max` bytes.
 * With `deadlineMs`, a body that takes longer to arrive throws BodyTimeoutError.
 */
export async function readCapped(req: Request, max: number, deadlineMs?: number): Promise<string | null> {
  if (Number(req.headers.get('content-length') ?? 0) > max) return null;
  if (!req.body) return '';
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let timedOut = false;
  const timer = deadlineMs
    ? setTimeout(() => {
        timedOut = true;
        reader.cancel().catch(() => {});
      }, deadlineMs)
    : undefined;
  try {
    return await readAll();
  } finally {
    clearTimeout(timer);
  }

  async function readAll(): Promise<string | null> {
  for (;;) {
    const { done, value } = await reader.read();
    if (timedOut) throw new BodyTimeoutError('request body too slow');
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
  }
}
