'use client';

import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { GuideDocument } from '@/components/guide/GuideDocument';
import { QuizRunner } from '@/components/quiz/QuizRunner';
import { ThemeSwatches } from '@/components/upload/ThemeSwatches';
import { downloadJobPdf, downloadSavedPdf, jsonFilename, saveBlob } from '@/lib/api';
import { quizFilename, toQuizFile } from '@/lib/quizFile';
import { setAppTheme, useAppTheme } from '@/lib/appTheme';
import type { RenderConfig } from '@/lib/config';
import type { Guide, GuideBundle } from '@/lib/guide-schema';
import { NotesPanel } from './NotesPanel';

type Source = { kind: 'job'; id: string; expiresAt: number | null } | { kind: 'saved' };

export function ResultView({ guides, source, initialRender }: { guides: Guide[]; source: Source; initialRender: RenderConfig }) {
  const [guideIndex, setGuideIndex] = useState(0);
  // Quiz-only results open on the quiz; the "viewer" tab is then the printable question sheet.
  const quizOnly = guides[0]?.config.output === 'quiz';
  const [tab, setTab] = useState<'viewer' | 'quiz'>(quizOnly ? 'quiz' : 'viewer');
  const tabs = quizOnly ? (['quiz', 'viewer'] as const) : (['viewer', 'quiz'] as const);
  const [renderBase, setRender] = useState<RenderConfig>(initialRender);
  // The guide theme is the site-wide theme: switching it recolors the app, the viewer, and the next PDF.
  const theme = useAppTheme();
  const render: RenderConfig = { ...renderBase, theme };
  const guide = guides[guideIndex];

  const pdf = useMutation({
    mutationFn: () =>
      source.kind === 'job' ? downloadJobPdf(source.id, guideIndex, render) : downloadSavedPdf(guides, guideIndex, render),
  });

  const downloadQuiz = () => {
    const quiz = toQuizFile(guide);
    saveBlob(new Blob([JSON.stringify(quiz, null, 2)], { type: 'application/json' }), quizFilename(guide.shortTitle));
  };

  const downloadJson = () => {
    const bundle: GuideBundle = { version: 1, guides };
    const title = guides.length === 1 ? guide.shortTitle : `${guides.length} study guides`;
    saveBlob(new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' }), jsonFilename(title));
  };

  return (
    <div className="mx-auto max-w-5xl px-3 py-5 sm:px-4">
      {guides.length > 1 ? (
        <nav className="mb-3 flex gap-1 overflow-x-auto" aria-label="Guides">
          {guides.map((g, i) => (
            <button
              key={i}
              type="button"
              onClick={() => setGuideIndex(i)}
              className={`shrink-0 rounded-t-md border-b-2 px-3 py-1.5 text-sm ${
                i === guideIndex ? 'border-brand-500 font-semibold text-brand-700' : 'border-transparent text-gray-600 hover:text-gray-900'
              }`}
            >
              {g.shortTitle}
            </button>
          ))}
        </nav>
      ) : null}

      <div className="sticky top-0 z-20 -mx-3 mb-4 flex flex-wrap items-center gap-2 border-b border-gray-200 bg-app-bg/95 px-3 py-2 backdrop-blur sm:-mx-4 sm:px-4">
        <div role="tablist" className="inline-flex rounded-lg border border-gray-300 bg-surface p-0.5">
          {tabs.map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              data-testid={`tab-${t}`}
              onClick={() => setTab(t)}
              className={`rounded-md px-3 py-1 text-sm font-medium ${tab === t ? 'bg-brand-500 text-white' : 'text-gray-700 hover:bg-gray-100'}`}
            >
              {t === 'quiz' ? 'Quiz' : quizOnly ? 'Print view' : 'Viewer'}
            </button>
          ))}
        </div>
        <ThemeSwatches compact value={theme} onChange={setAppTheme} />
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={downloadQuiz}
            className="rounded-lg border border-gray-300 bg-surface px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"
            data-testid="download-quiz"
            title="Just the practice questions, to reopen in quiz mode later"
          >
            Export quiz
          </button>
          {quizOnly ? null : (
            <button
            type="button"
            onClick={downloadJson}
            className="rounded-lg border border-gray-300 bg-surface px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"
            data-testid="download-json"
          >
            Save .json
          </button>
          )}
          <button
            type="button"
            onClick={() => pdf.mutate()}
            disabled={pdf.isPending}
            data-testid="download-pdf"
            className="rounded-lg bg-brand-500 px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-60"
          >
            {pdf.isPending ? 'Rendering PDF…' : 'Download PDF'}
          </button>
        </div>
      </div>
      {pdf.error ? (
        <p className="mb-3 text-sm text-red-700" role="alert">
          {(pdf.error as Error).message}
        </p>
      ) : null}

      {source.kind === 'job' ? (
        <p className="mb-3 text-xs text-gray-500">
          Kept on the server for about 2 hours{source.expiresAt ? ` (until ${new Date(source.expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })})` : ''}{' '}
          and lost if it restarts. {quizOnly ? 'Export the quiz or download the PDF to keep it.' : 'Download the PDF or save the .json to keep it.'}
        </p>
      ) : (
        <p className="mb-3 text-xs text-gray-500">Opened from a saved .json file.</p>
      )}

      {tab === 'viewer' ? (
        <>
          <NotesPanel guide={guide} />
          <div className="mb-3 flex flex-wrap items-center gap-3 text-xs text-gray-600">
            <label className="flex items-center gap-1">
              Density
              <select
                className="rounded border border-gray-300 bg-surface px-1 py-0.5"
                value={render.density}
                onChange={(e) => setRender({ ...render, density: e.target.value as RenderConfig['density'] })}
              >
                <option value="compact">Compact</option>
                <option value="comfortable">Comfortable</option>
              </select>
            </label>
            <label className="flex items-center gap-1">
              MCQ columns
              <select
                className="rounded border border-gray-300 bg-surface px-1 py-0.5"
                value={render.mcqColumns}
                onChange={(e) => setRender({ ...render, mcqColumns: Number(e.target.value) === 1 ? 1 : 2 })}
              >
                <option value={2}>2</option>
                <option value={1}>1</option>
              </select>
            </label>
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                className="accent-brand-500"
                checked={render.includeAnswerKey}
                onChange={(e) => setRender({ ...render, includeAnswerKey: e.target.checked })}
              />
              Answer keys
            </label>
          </div>
          <div className="overflow-x-auto pb-8" data-testid="viewer">
            <div className="g-paper" data-theme={render.theme}>
              <GuideDocument guide={guide} render={render} />
            </div>
          </div>
        </>
      ) : (
        <QuizRunner key={guideIndex} guide={guide} />
      )}
    </div>
  );
}
