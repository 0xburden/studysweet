import { LectureDraftSchema, type LectureDraft, type VerifyPatch } from '@/lib/guide-schema';

function decodePointer(path: string): string[] | null {
  if (!path.startsWith('/')) return null;
  return path
    .slice(1)
    .split('/')
    .map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
}

/**
 * Apply verify-pass patches (JSON Pointer → replacement string) to a lecture
 * draft. Only existing string fields can be replaced; "/objectives/-" with
 * "objective || answer" appends an objective. Invalid patches are skipped.
 * Each patch is validated on its own; patches that break the schema are skipped.
 */
export function applyPatches(
  draft: LectureDraft,
  patches: VerifyPatch[],
): { draft: LectureDraft; applied: number; skipped: string[] } {
  let current = draft;
  const skipped: string[] = [];
  let applied = 0;
  for (const p of patches) {
    // Apply each patch to a clone and validate it alone, so one bad patch
    // (e.g. an invalid enum value) can't discard all the good ones.
    const next = structuredClone(current) as unknown as Record<string, unknown>;
    const segs = decodePointer(p.path);
    if (!segs || segs.length === 0) {
      skipped.push(`${p.path}: bad pointer`);
      continue;
    }
    if (segs.length === 2 && segs[0] === 'objectives' && segs[1] === '-') {
      const [objective, answer] = p.fix.split('||').map((s) => s.trim());
      if (objective && answer) {
        (next.objectives as Array<{ objective: string; answer: string }>).push({ objective, answer });
        const ok = LectureDraftSchema.safeParse(next);
        if (ok.success) {
          current = ok.data;
          applied++;
        } else skipped.push(`${p.path}: result failed validation`);
      } else skipped.push(`${p.path}: expected "objective || answer"`);
      continue;
    }
    let parent: unknown = next;
    for (const seg of segs.slice(0, -1)) {
      parent = parent && typeof parent === 'object' ? (parent as Record<string, unknown>)[seg] : undefined;
    }
    const last = segs[segs.length - 1];
    if (!parent || typeof parent !== 'object') {
      skipped.push(`${p.path}: no such path`);
      continue;
    }
    const container = parent as Record<string, unknown>;
    if (last === '__proto__' || last === 'constructor' || last === 'prototype') {
      skipped.push(`${p.path}: forbidden key`);
      continue;
    }
    if (Array.isArray(parent) && !/^\d+$/.test(last)) {
      skipped.push(`${p.path}: bad array index`);
      continue;
    }
    if (typeof container[last] !== 'string') {
      skipped.push(`${p.path}: not a string field`);
      continue;
    }
    container[last] = p.fix;
    const ok = LectureDraftSchema.safeParse(next);
    if (!ok.success) {
      skipped.push(`${p.path}: result failed validation`);
      continue;
    }
    current = ok.data;
    applied++;
  }
  return { draft: current, applied, skipped };
}
