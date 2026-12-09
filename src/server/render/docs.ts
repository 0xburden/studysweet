import { randomUUID } from 'node:crypto';
import type { Guide } from '@/lib/guide-schema';
import { getJob } from '../jobs/store';

/** Ephemeral guide documents for POST /api/render (saved-JSON reprints). */
type State = { docs: Map<string, { guides: Guide[]; expires: number }> };
const g = globalThis as unknown as { __studysweetRenderDocs?: State };
const state: State = (g.__studysweetRenderDocs ??= { docs: new Map() });

export function putRenderDoc(guides: Guide[]): string {
  const now = Date.now();
  for (const [k, v] of state.docs) if (v.expires < now) state.docs.delete(k);
  const id = `r_${randomUUID()}`;
  state.docs.set(id, { guides, expires: now + 5 * 60 * 1000 });
  return id;
}

export function dropRenderDoc(id: string) {
  state.docs.delete(id);
}

/** Resolve a print document id: a job id or an ephemeral render doc. */
export function guidesForDoc(id: string): Guide[] | undefined {
  if (id.startsWith('r_')) return state.docs.get(id)?.guides;
  const job = getJob(id);
  return job?.status === 'done' ? job.guides : undefined;
}
