import { STATUS_LABEL, type ObjectiveStatus, type ObjectiveStats } from '@/lib/learning/mastery';

export const STATUS_STYLE: Record<ObjectiveStatus, { chip: string; bar: string }> = {
  reinforce: { chip: 'bg-red-100 text-red-900', bar: 'bg-red-500' },
  insufficient: { chip: 'bg-amber-100 text-amber-900', bar: 'bg-amber-200' },
  unassessed: { chip: 'bg-gray-100 text-gray-700', bar: 'bg-gray-300' },
  retention: { chip: 'bg-sky-100 text-sky-900', bar: 'bg-sky-500' },
  demonstrated: { chip: 'bg-green-50 text-green-900', bar: 'bg-green-500' },
};

/** Display order: what needs attention first. */
export const STATUS_ORDER: ObjectiveStatus[] = ['reinforce', 'insufficient', 'retention', 'unassessed', 'demonstrated'];

export function StatusChip({ status }: { status: ObjectiveStatus }) {
  return (
    <span className={`inline-block shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold ${STATUS_STYLE[status].chip}`} data-status={status}>
      {STATUS_LABEL[status]}
    </span>
  );
}

/** "4/6 new questions" (independent evidence), plus repeats when there are any. */
export function evidenceText(s: ObjectiveStats): string {
  if (s.independent === 0 && s.repeats === 0) return 'No answers yet';
  const parts = [`${s.independentCorrect}/${s.independent} new question${s.independent === 1 ? '' : 's'}`];
  if (s.repeats > 0) parts.push(`${s.repeatCorrect}/${s.repeats} repeats`);
  return parts.join(' · ');
}

export function formatDate(t: number | null): string {
  if (t === null) return '–';
  return new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export const MODE_LABEL = { comprehensive: 'Comprehensive', targeted: 'Targeted', retry: 'Retry missed', retention: 'Retention' } as const;
