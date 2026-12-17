import Link from 'next/link';
import { Providers } from '@/components/app/Providers';

export default function AppLayout({ children }: LayoutProps<'/'>) {
  return (
    <Providers>
      <div className="app-chrome min-h-screen">
        <header className="border-b border-brand-100 bg-surface">
          <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
            <Link href="/" className="flex items-center gap-2 font-bold text-brand-700">
              <span aria-hidden className="inline-block h-5 w-5 rounded bg-brand-500" />
              StudySweet
            </Link>
            <nav className="flex items-center gap-4 text-sm">
              <Link href="/" className="text-gray-600 hover:text-brand-700">
                New guide
              </Link>
              <Link href="/quiz" className="text-gray-600 hover:text-brand-700" data-testid="nav-quiz">
                Quiz
              </Link>
              <Link href="/progress" className="text-gray-600 hover:text-brand-700" data-testid="nav-progress">
                Progress
              </Link>
            </nav>
          </div>
        </header>
        <main>{children}</main>
      </div>
    </Providers>
  );
}
