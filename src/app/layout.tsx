import type { Metadata, Viewport } from 'next';
import './globals.css';
import './guide.css';

export const metadata: Metadata = {
  title: 'StudySweet: exam-ready study guides from lecture PDFs',
  description: 'Turn lecture PDFs into a compact, themed study guide with practice MCQs and a quiz.',
};

export const viewport: Viewport = { themeColor: '#d63384' };

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
