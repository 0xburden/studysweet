'use client';

import { RichText } from '@/components/guide/RichText';
import type { Note } from '@/lib/guide-schema';

const TYPE_STYLE: Record<Note['type'], { label: string; cls: string }> = {
  correction: { label: 'Corrected', cls: 'bg-amber-100 text-amber-900' },
  discrepancy: { label: 'Discrepancy', cls: 'bg-red-100 text-red-900' },
  added: { label: 'Added', cls: 'bg-sky-100 text-sky-900' },
  unreadable: { label: 'Unreadable', cls: 'bg-gray-200 text-gray-800' },
  coverage: { label: 'Coverage', cls: 'bg-violet-100 text-violet-900' },
};

/** Notes & flags (discrepancies, corrections, coverage gaps) shown before and after a quiz. */
export function QuizNotes({
  notes,
  title = 'Notes & flags',
  intro,
  defaultOpen = true,
}: {
  notes: Array<Note & { lecture: string | null }>;
  title?: string;
  intro?: string;
  defaultOpen?: boolean;
}) {
  if (notes.length === 0) return null;
  return (
    <details open={defaultOpen} className="group mt-4 rounded-xl border border-amber-200 bg-amber-50/60 p-3" data-testid="quiz-notes">
      <summary className="cursor-pointer list-none text-sm font-semibold text-gray-900">
        {title} <span className="font-normal text-gray-500">({notes.length})</span>
        <span className="ml-1 text-xs font-normal text-gray-500 group-open:hidden">show</span>
      </summary>
      {intro ? <p className="mt-1 text-xs text-gray-600">{intro}</p> : null}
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
    </details>
  );
}
