import Link from 'next/link';
import { Providers } from '@/components/app/Providers';

export default function AppLayout({ children }: LayoutProps<'/'>) {
  return (
    <Providers>
      <div className="app-chrome min-h-screen">
        <header className="border-b border-brand-100 bg-white">
          <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
            <Link href="/" className="flex items-center gap-2 font-bold text-brand-700">
              <span aria-hidden className="inline-block h-5 w-5 rounded bg-brand-500" />
              StudySweet
            </Link>
            <span className="hidden text-xs text-gray-500 sm:block">Lecture PDFs → exam-ready study guide</span>
          </div>
        </header>
        <main>{children}</main>
      </div>
    </Providers>
  );
}
