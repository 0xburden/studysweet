'use client';

import Link from 'next/link';
import { useSyncExternalStore } from 'react';
import type { RenderConfig } from '@/lib/config';
import { getSavedGuide } from '@/lib/savedGuide';
import { ResultView } from './ResultView';

const subscribe = () => () => {};

export function SavedClient({ initialRender }: { initialRender: RenderConfig }) {
  // Saved guides live only in this browser tab (sessionStorage); read after hydration.
  const bundle = useSyncExternalStore(subscribe, getSavedGuide, () => undefined);
  if (bundle === undefined) return <div className="mx-auto max-w-2xl px-4 py-10 text-sm text-gray-500">Loading…</div>;
  if (!bundle) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <h1 className="text-xl font-bold text-brand-700">No saved guide open</h1>
        <p className="mt-2 text-sm text-gray-600">Open a .json guide from the start page.</p>
        <Link href="/" className="mt-5 inline-block rounded-md bg-brand-500 px-4 py-2 text-sm font-semibold text-white">
          Back to the start
        </Link>
      </div>
    );
  }
  return <ResultView guides={bundle.guides} source={{ kind: 'saved' }} initialRender={initialRender} />;
}
