'use client';

import type { ReactNode } from 'react';
import { MCQ_CAP, type GenerationConfig, type RenderConfig } from '@/lib/config';

type SectionKey = Exclude<keyof GenerationConfig['sections'], 'objectives'>;
const SECTION_LABELS: Record<SectionKey, string> = {
  keyTables: 'Key tables',
  cases: 'Case walkthroughs',
  pearls: 'Clinical pearls',
  knowForExam: '"Know for the exam" box',
  coverSummary: 'Cover summary table (2+ lectures)',
  rapidReview: 'Night-before rapid review',
};

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-xs font-semibold text-gray-700">{label}</span>
      <div className="mt-1">{children}</div>
      {hint ? <span className="mt-0.5 block text-xs text-gray-500">{hint}</span> : null}
    </label>
  );
}

function Segmented<T extends string>({
  value,
  options,
  onChange,
  name,
}: {
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (v: T) => void;
  name: string;
}) {
  return (
    <div role="radiogroup" aria-label={name} className="inline-flex rounded-md border border-gray-300 bg-surface p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`rounded px-2.5 py-1 text-xs font-medium ${value === o.value ? 'bg-brand-500 text-white' : 'text-gray-700 hover:bg-gray-100'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const input = 'w-full rounded-md border border-gray-300 bg-surface px-2 py-1.5 text-sm focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500';

/** Every generation option from the spec, collapsed by default with defaults pre-set. */
export function ConfigPanel({
  config,
  onChange,
  render,
  onRenderChange,
}: {
  config: GenerationConfig;
  onChange: (c: GenerationConfig) => void;
  render: RenderConfig;
  onRenderChange: (r: RenderConfig) => void;
}) {
  const set = <K extends keyof GenerationConfig>(k: K, v: GenerationConfig[K]) => onChange({ ...config, [k]: v });
  const quiz = config.output === 'quiz';
  const cap = MCQ_CAP[config.output];
  const min = quiz ? 1 : 0;
  const noun = quiz ? 'quiz' : 'guide';
  return (
    <details className="group rounded-xl border border-gray-200 bg-surface" data-testid="options">
      <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-sm font-semibold text-gray-800">
        Options
        <span className="text-xs font-normal text-gray-500 group-open:hidden">
          {quiz ? 'defaults: one combined quiz, 15 questions per lecture' : 'defaults: one combined guide, quick depth, 15 MCQs per lecture'}
        </span>
        <span className="hidden text-gray-400 group-open:inline">▲</span>
      </summary>
      <div className="grid gap-4 border-t border-gray-100 px-4 py-4 sm:grid-cols-2">
        <Field label={quiz ? 'Quizzes' : 'Guides'} hint={`With several PDFs: one combined ${noun}, or one ${noun} per PDF.`}>
          <Segmented
            name="Mode"
            value={config.mode}
            onChange={(v) => set('mode', v)}
            options={[
              { value: 'combined', label: 'One combined' },
              { value: 'perFile', label: 'One per PDF' },
            ]}
          />
        </Field>
        {quiz ? null : (
        <Field label="Depth" hint="Quick ≈ 2–3 pages per lecture; deep ≈ 5–8.">
          <Segmented
            name="Depth"
            value={config.depth}
            onChange={(v) => set('depth', v)}
            options={[
              { value: 'quick', label: 'Quick' },
              { value: 'standard', label: 'Standard' },
              { value: 'deep', label: 'Deep' },
            ]}
          />
        </Field>
        )}
        <Field label={quiz ? 'Questions per lecture' : 'MCQs per lecture'} hint={`${min} to ${cap}.`}>
          <input
            type="number"
            min={min}
            max={cap}
            className={input}
            data-testid="mcq-count"
            value={config.mcqsPerLecture}
            onChange={(e) => set('mcqsPerLecture', Math.max(min, Math.min(cap, Math.round(Number(e.target.value) || 0))))}
          />
        </Field>
        <Field label="Density" hint="Compact matches the hand-made guides. Can change after generating.">
          <Segmented
            name="Density"
            value={render.density}
            onChange={(v) => onRenderChange({ ...render, density: v })}
            options={[
              { value: 'compact', label: 'Compact' },
              { value: 'comfortable', label: 'Comfortable' },
            ]}
          />
        </Field>
        <Field label="Subject">
          <input className={input} maxLength={80} value={config.subject} onChange={(e) => set('subject', e.target.value)} />
        </Field>
        <Field label="Exam style">
          <input className={input} maxLength={80} value={config.examStyle} onChange={(e) => set('examStyle', e.target.value)} />
        </Field>
        <Field label="Course label (page footer)" hint='For example "VMEDG 1756".'>
          <input
            className={input}
            maxLength={80}
            value={config.courseLabel ?? ''}
            placeholder="optional"
            onChange={(e) => set('courseLabel', e.target.value.trim() ? e.target.value : undefined)}
          />
        </Field>
        {quiz ? null : (
        <fieldset className="space-y-1.5">
          <legend className="text-xs font-semibold text-gray-700">Sections</legend>
          <label className="flex items-center gap-2 text-sm text-gray-500">
            <input type="checkbox" checked disabled /> Learning objectives (always)
          </label>
          {(Object.keys(SECTION_LABELS) as SectionKey[]).map((k) => (
            <label key={k} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="accent-brand-500"
                checked={config.sections[k]}
                onChange={(e) => set('sections', { ...config.sections, [k]: e.target.checked })}
              />
              {SECTION_LABELS[k]}
            </label>
          ))}
        </fieldset>
        )}
        <fieldset className="space-y-1.5">
          <legend className="text-xs font-semibold text-gray-700">Quality</legend>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="accent-brand-500" checked={config.verifyPass} onChange={(e) => set('verifyPass', e.target.checked)} />
            {quiz ? 'Verify pass (second AI pass re-checks every answer; costs more)' : 'Verify pass (second AI pass re-checks numbers; costs more)'}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="accent-brand-500" checked={config.avoidEmDashes} onChange={(e) => set('avoidEmDashes', e.target.checked)} />
            Avoid em dashes
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="accent-brand-500"
              checked={render.includeAnswerKey}
              onChange={(e) => onRenderChange({ ...render, includeAnswerKey: e.target.checked })}
            />
            Include answer keys in the PDF
          </label>
        </fieldset>
        <div className="sm:col-span-2">
          <Field label="Custom instructions" hint='For example "focus on drug doses" or "include the species differences".'>
            <textarea
              className={`${input} min-h-[64px]`}
              maxLength={2000}
              value={config.customInstructions}
              onChange={(e) => set('customInstructions', e.target.value)}
            />
          </Field>
        </div>
      </div>
    </details>
  );
}
