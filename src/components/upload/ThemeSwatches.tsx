'use client';

import { THEMES, type ThemeName } from '@/lib/config';
import { THEME_LABELS } from '@/lib/themes';

/** Three theme cards, each showing a tiny banner + table sample in that theme. */
export function ThemeSwatches({
  value,
  onChange,
  compact = false,
}: {
  value: ThemeName;
  onChange: (t: ThemeName) => void;
  compact?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label="Guide theme" className={compact ? 'flex gap-2' : 'grid grid-cols-3 gap-3'}>
      {THEMES.map((t) => {
        const selected = value === t;
        return (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(t)}
            data-testid={`theme-${t}`}
            className={`rounded-lg border-2 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
              selected ? 'border-brand-500 shadow-sm' : 'border-transparent hover:border-brand-200'
            } ${compact ? 'p-1' : 'p-1.5'} bg-surface`}
          >
            <div data-theme={t} className="overflow-hidden rounded" style={{ background: 'var(--g-page)' }}>
              {compact ? (
                <div className="flex h-6 w-12 flex-col">
                  <div className="h-2" style={{ background: 'var(--g-primary)' }} />
                  <div className="h-2" style={{ background: 'var(--g-table-head)' }} />
                  <div className="h-2" style={{ background: 'var(--g-zebra)' }} />
                </div>
              ) : (
                <div className="p-1.5 text-[9px] leading-tight" style={{ color: 'var(--g-text)' }}>
                  <div className="mb-1 rounded-sm px-1.5 py-1 font-bold" style={{ background: 'var(--g-primary)', color: 'var(--g-on-primary)' }}>
                    Lecture 1: CKD
                  </div>
                  <div className="grid grid-cols-[1fr_2fr]">
                    <div className="px-1 py-0.5 font-bold" style={{ background: 'var(--g-table-head)', color: 'var(--g-on-primary)' }}>Topic</div>
                    <div className="px-1 py-0.5 font-bold" style={{ background: 'var(--g-table-head)', color: 'var(--g-on-primary)' }}>Pearl</div>
                    <div className="px-1 py-0.5 font-bold" style={{ color: 'var(--g-heading)', border: '1px solid var(--g-border)' }}>SDMA</div>
                    <div className="px-1 py-0.5" style={{ border: '1px solid var(--g-border)' }}>Rises earlier</div>
                    <div className="px-1 py-0.5 font-bold" style={{ color: 'var(--g-heading)', background: 'var(--g-zebra)', border: '1px solid var(--g-border)' }}>USG</div>
                    <div className="px-1 py-0.5" style={{ background: 'var(--g-zebra)', border: '1px solid var(--g-border)' }}>Falls at 66%</div>
                  </div>
                </div>
              )}
            </div>
            {compact ? <span className="sr-only">{THEME_LABELS[t]}</span> : <div className="mt-1 text-center text-xs font-medium text-gray-700">{THEME_LABELS[t]}</div>}
          </button>
        );
      })}
    </div>
  );
}
