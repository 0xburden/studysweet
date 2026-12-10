'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { createJob, fetchLimits } from '@/lib/api';
import {
  MCQ_CAP,
  DEFAULT_GENERATION_CONFIG,
  DEFAULT_RENDER_CONFIG,
  renderConfigToSearchParams,
  type GenerationConfig,
  type RenderConfig,
} from '@/lib/config';
import { setAppTheme, useAppTheme } from '@/lib/appTheme';
import { parseOpenedFile, setSavedQuiz } from '@/lib/quizFile';
import { setSavedGuide } from '@/lib/savedGuide';
import { ConfigPanel } from './ConfigPanel';
import { Dropzone } from './Dropzone';
import { FileList, type UploadItem } from './FileList';
import { ThemeSwatches } from './ThemeSwatches';

const MB = 1024 * 1024;
let nextId = 0;

function isPdf(f: File) {
  return f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf');
}

export function HomeClient() {
  const router = useRouter();
  const [items, setItems] = useState<UploadItem[]>([]);
  const [config, setConfig] = useState<GenerationConfig>(DEFAULT_GENERATION_CONFIG);
  const [renderBase, setRender] = useState<RenderConfig>(DEFAULT_RENDER_CONFIG);
  // The guide theme is the site-wide theme (picking it recolors the whole app).
  const theme = useAppTheme();
  const render: RenderConfig = { ...renderBase, theme };
  const [fileError, setFileError] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const importInput = useRef<HTMLInputElement>(null);
  const limits = useQuery({ queryKey: ['limits'], queryFn: fetchLimits, staleTime: 30_000 });

  const generate = useMutation({
    mutationFn: () => createJob(items.map((i) => i.file), config),
    onSuccess: ({ jobId }) => {
      router.push(`/jobs/${jobId}?${renderConfigToSearchParams(render)}`);
    },
  });

  const addFiles = (files: File[]) => {
    setFileError(null);
    const l = limits.data;
    const rejected = files.filter((f) => !isPdf(f));
    let pdfs = files.filter(isPdf);
    const problems: string[] = [];
    if (rejected.length) problems.push(`Skipped ${rejected.map((f) => `"${f.name}"`).join(', ')}: only PDFs are supported.`);
    if (l) {
      const big = pdfs.filter((f) => f.size > l.maxFileMb * MB);
      if (big.length) problems.push(`Skipped ${big.map((f) => `"${f.name}"`).join(', ')}: over ${l.maxFileMb} MB.`);
      pdfs = pdfs.filter((f) => f.size <= l.maxFileMb * MB);
      const room = l.maxFiles - items.length;
      if (pdfs.length > room) {
        problems.push(`Only ${l.maxFiles} PDFs per guide; skipped ${pdfs.length - room}.`);
        pdfs = pdfs.slice(0, Math.max(0, room));
      }
    }
    if (problems.length) setFileError(problems.join(' '));
    setItems((prev) => [...prev, ...pdfs.map((file) => ({ id: `f${nextId++}`, file }))]);
  };

  const quizOnly = config.output === 'quiz';
  const totalBytes = items.reduce((n, i) => n + i.file.size, 0);
  const overTotal = limits.data ? totalBytes > limits.data.maxTotalMb * MB : false;
  const activeJob = limits.data?.activeJobId;

  const openSaved = async (file: File) => {
    setImportError(null);
    try {
      const opened = parseOpenedFile(await file.text());
      if (opened.kind === 'quiz') {
        setSavedQuiz(opened.quiz);
        router.push('/quiz');
        return;
      }
      setSavedGuide(opened.bundle);
      router.push(`/saved?${renderConfigToSearchParams(render)}`);
    } catch (e) {
      setImportError((e as Error).message);
    }
  };

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <h1 className="text-2xl font-bold text-gray-900">{quizOnly ? 'Make a practice quiz' : 'Make a study guide'}</h1>
      <p className="mt-1 text-sm text-gray-600">
        {quizOnly
          ? 'Add your lecture PDFs and get exam-style practice questions with answer explanations, spread across every objective. Take the quiz here, export it, or print it.'
          : 'Add your lecture PDFs and get a compact, exam-ready guide: objectives answered, key tables, clinical pearls, practice MCQs, and a night-before review. Download it as a PDF or quiz yourself.'}
      </p>

      <div role="radiogroup" aria-label="What to make" className="mt-5 grid grid-cols-2 gap-3" data-testid="output-switch">
        {(
          [
            { value: 'guide', title: 'Study guide', desc: 'Objectives, tables, pearls, MCQs, rapid review' },
            { value: 'quiz', title: 'Quiz only', desc: `Just practice questions (up to ${MCQ_CAP.quiz} per lecture)` },
          ] as const
        ).map((o) => {
          const selected = config.output === o.value;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={selected}
              data-testid={`output-${o.value}`}
              onClick={() =>
                setConfig({ ...config, output: o.value, mcqsPerLecture: Math.min(config.mcqsPerLecture, MCQ_CAP[o.value]) || 15 })
              }
              className={`rounded-xl border-2 bg-surface px-4 py-3 text-left transition ${
                selected ? 'border-brand-500 shadow-sm' : 'border-gray-200 hover:border-brand-200'
              }`}
            >
              <span className={`block text-sm font-semibold ${selected ? 'text-brand-700' : 'text-gray-900'}`}>{o.title}</span>
              <span className="mt-0.5 block text-xs text-gray-500">{o.desc}</span>
            </button>
          );
        })}
      </div>

      {activeJob ? (
        <div className="mt-4 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm">
          You have a guide in progress.{' '}
          <Link className="font-medium text-brand-700 underline" href={`/jobs/${activeJob}`}>
            View it
          </Link>
        </div>
      ) : limits.data?.otherJobInProgress ? (
        <div className="mt-4 rounded-lg border border-gray-200 bg-surface px-3 py-2 text-sm text-gray-600">
          Someone on your network is generating a guide right now; you can start yours when it finishes.
        </div>
      ) : null}

      <section className="mt-6">
        <h2 className="mb-2 text-sm font-semibold text-gray-800">1. Pick a theme</h2>
        <ThemeSwatches value={theme} onChange={setAppTheme} />
      </section>

      <section className="mt-6">
        <h2 className="mb-2 text-sm font-semibold text-gray-800">2. Add lecture PDFs</h2>
        <Dropzone
          onFiles={addFiles}
          disabled={generate.isPending}
          hint={
            limits.data
              ? `Up to ${limits.data.maxFiles} PDFs, ${limits.data.maxPagesPerFile} pages and ${limits.data.maxFileMb} MB each. Long decks take longer.`
              : undefined
          }
        />
        {fileError ? <p className="mt-2 text-sm text-red-700" role="alert">{fileError}</p> : null}
        <div className="mt-3">
          <FileList items={items} onChange={setItems} />
        </div>
        {overTotal && limits.data ? (
          <p className="mt-2 text-sm text-red-700">The files add up to more than {limits.data.maxTotalMb} MB. Remove some.</p>
        ) : null}
      </section>

      <section className="mt-6">
        <ConfigPanel config={config} onChange={setConfig} render={render} onRenderChange={setRender} />
      </section>

      <section className="mt-6">
        <button
          type="button"
          data-testid="generate"
          disabled={items.length === 0 || generate.isPending || overTotal}
          onClick={() => generate.mutate()}
          className="w-full rounded-xl bg-brand-500 px-4 py-3 text-base font-semibold text-white shadow-sm transition hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {generate.isPending
            ? 'Uploading…'
            : items.length > 1 && config.mode === 'perFile'
              ? `Generate ${items.length} ${quizOnly ? 'quizzes' : 'guides'}`
              : quizOnly
                ? 'Generate quiz'
                : 'Generate study guide'}
        </button>
        {generate.error ? (
          <p className="mt-2 text-sm text-red-700" role="alert" data-testid="generate-error">
            {(generate.error as Error).message}
          </p>
        ) : null}
        <p className="mt-2 text-xs text-gray-500">
          Generation takes a few minutes. Results are kept for about 2 hours and are lost if the server restarts, so download your
          PDF (or the .json) when it&apos;s ready.
          {limits.data ? ` ${limits.data.jobsRemainingThisHour} guide${limits.data.jobsRemainingThisHour === 1 ? '' : 's'} left this hour.` : ''}
        </p>
      </section>

      <section className="mt-8 border-t border-gray-200 pt-4">
        <button type="button" onClick={() => importInput.current?.click()} className="text-sm font-medium text-brand-700 underline">
          Open a saved guide or quiz (.json)
        </button>
        <input
          ref={importInput}
          type="file"
          accept="application/json,.json"
          hidden
          data-testid="import-input"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void openSaved(f);
            e.target.value = '';
          }}
        />
        {importError ? <p className="mt-1 text-sm text-red-700" role="alert">{importError}</p> : null}
        <p className="mt-1 text-xs text-gray-500">
          Reopen a guide you saved earlier (view, quiz, or print it again), or an exported quiz. Or go straight to{' '}
          <Link href="/quiz" className="text-brand-700 underline">
            quiz mode
          </Link>
          .
        </p>
      </section>
    </div>
  );
}
