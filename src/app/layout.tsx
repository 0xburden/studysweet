import type { Metadata, Viewport } from 'next';
import { APP_THEME_BOOT_SCRIPT, THEME_COLOR } from '@/lib/appThemeShared';
import './globals.css';
import './guide.css';

export const metadata: Metadata = {
  title: 'StudySweet: exam-ready study guides from lecture PDFs',
  description: 'Turn lecture PDFs into a compact, themed study guide with practice MCQs and a quiz.',
};

export const viewport: Viewport = { themeColor: THEME_COLOR.pink };

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    // data-app-theme is replaced before paint by the boot script (saved choice).
    <html lang="en" data-app-theme="pink" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: APP_THEME_BOOT_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
