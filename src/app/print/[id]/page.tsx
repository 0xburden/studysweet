import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { GuideDocument } from '@/components/guide/GuideDocument';
import { renderConfigFromSearchParams } from '@/lib/config';
import { THEME_TOKENS } from '@/lib/themes';
import { guidesForDoc } from '@/server/render/docs';
import { verifyPrintToken } from '@/server/render/token';
import { printPageCss } from './printCss';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Print-only render of a guide (no app chrome). Token-gated; loaded by headless Chromium. */
export default async function PrintPage(props: PageProps<'/print/[id]'>) {
  const { id } = await props.params;
  const sp = await props.searchParams;
  const token = typeof sp.token === 'string' ? sp.token : undefined;
  if (!verifyPrintToken(id, token)) notFound();
  const guides = guidesForDoc(id);
  if (!guides) notFound();
  const idx = Math.max(0, Math.min(guides.length - 1, Number(sp.guide ?? 0) || 0));
  const guide = guides[idx];
  const render = renderConfigFromSearchParams(sp);
  const css = printPageCss({ guide, tokens: THEME_TOKENS[render.theme] });
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: css }} />
      <GuideDocument guide={guide} render={render} />
    </>
  );
}
