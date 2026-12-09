import { PDFDocument, StandardFonts } from 'pdf-lib';
import type { APIRequestContext } from '@playwright/test';

/** A small synthetic lecture PDF (the mock LLM ignores its content). */
export async function lecturePdf(title: string, pages = 3): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([792, 612]);
    page.drawText(`${title}: slide ${i + 1}`, { x: 40, y: 540, size: 28, font });
    page.drawText('Learning objectives: stage chronic kidney disease using creatinine and SDMA.', { x: 40, y: 480, size: 14, font });
  }
  return Buffer.from(await doc.save());
}

let ipCounter = 0;
/** A unique fake client IP per test (TRUST_PROXY=true reads X-Forwarded-For). */
export function freshIp(): string {
  ipCounter++;
  return `10.${Math.floor(Math.random() * 200)}.${ipCounter}.${Math.floor(Math.random() * 250) + 1}`;
}

export async function createJobViaApi(request: APIRequestContext, ip: string, files: Array<{ name: string; buffer: Buffer; mimeType?: string }>, config: object = {}) {
  const form = new FormData();
  for (const f of files) form.append('files', new File([new Uint8Array(f.buffer)], f.name, { type: f.mimeType ?? 'application/pdf' }));
  form.append('config', JSON.stringify(config));
  return request.post('/api/jobs', { headers: { 'X-Forwarded-For': ip }, multipart: form });
}

export async function waitForJob(request: APIRequestContext, id: string, timeoutMs = 30_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = await request.get(`/api/jobs/${id}`);
    const body = await res.json();
    if (['done', 'error', 'canceled'].includes(body.status)) return body;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('job did not finish');
}
