'use client';

import { allNotes } from '@/components/guide/GuideDocument';
import { RichText } from '@/components/guide/RichText';
import type { Guide, Note } from '@/lib/guide-schema';

const TYPE_STYLE: Record<Note['type'], { label: string; cls: string }> = {
  correction: { label: 'Corrected', cls: 'bg-amber-100 text-amber-900' },
  discrepancy: { label: 'Discrepancy', cls: 'bg-red-100 text-red-900' },
  added: { label: 'Added', cls: 'bg-sky-100 text-sky-900' },
  unreadable: { label: 'Unreadable', cls: 'bg-gray-200 text-gray-800' },
  coverage: { label: 'Coverage', cls: 'bg-violet-100 text-violet-900' },
};

/** The honesty surface: every correction, discrepancy, addition, and unreadable slide. Always visible. */
export function NotesPanel({ guide }: { guide: Guide }) {
  const notes = allNotes(guide);
  return (
    <section className="mb-4 rounded-xl border border-amber-200 bg-amber-50/60 p-3" data-testid="notes-panel" aria-label="Notes and flags">
      <h2 className="text-sm font-semibold text-gray-900">
        Notes &amp; flags <span className="font-normal text-gray-500">({notes.length})</span>
      </h2>
      {notes.length === 0 ? (
        <p className="mt-1 text-sm text-gray-600">No corrections, discrepancies, or unreadable slides were flagged.</p>
      ) : (
        <>
          <p className="mt-0.5 text-xs text-gray-600">Check these against your slides: they are where the guide differs from, adds to, or could not read the lecture.</p>
          <ul className="mt-2 space-y-1.5">
            {notes.map((n, i) => (
              <li key={i} className="flex gap-2 text-sm">
                <span className={`h-fit shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold ${TYPE_STYLE[n.type].cls}`}>
                  {TYPE_STYLE[n.type].label}
                </span>
                <span className="text-gray-800">
                  {n.lecture ? <span className="font-semibold">{n.lecture}: </span> : null}
                  <RichText text={n.text} />
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
