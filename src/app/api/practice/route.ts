import { clientIp } from '@/server/guard/clientIp';
import { handlePractice } from '@/server/practice/handle';

export const dynamic = 'force-dynamic';
export const maxDuration = 180;

/** Write fresh practice questions for chosen objectives (no PDFs, no server state). */
export async function POST(request: Request) {
  return handlePractice(request, await clientIp());
}
