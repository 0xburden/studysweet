import type { Guide } from '@/lib/guide-schema';
import { richToPlain } from '@/lib/richtext';
import type { ThemeTokens } from '@/lib/themes';

/** Quote a string for CSS `content:`; escapes quotes, backslashes, newlines, and `<` (no </style> breakout). */
export function cssString(s: string): string {
  // Escape backslash first, then quotes, every control character (CSS treats
  // \f, \r, \n as newlines that end a string), and < > (no </style> breakout).
  return `"${s
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/[\u0000-\u001f\u007f<>]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `)}"`;
}

export function footerText(guide: Guide): string {
  const parts = [
    guide.courseLabel,
    richToPlain(guide.shortTitle),
    guide.sourceCredit && guide.sourceCredit !== 'the'
      ? `Based on ${guide.sourceCredit} lecture slides`
      : 'Based on the lecture slides',
  ].filter(Boolean);
  return parts.join('  |  ');
}

/**
 * Page box CSS for Chromium's PDF output:
 *  - `@page` background paints the full sheet (dark theme has no white margins)
 *  - a thin primary band across the top via the top margin boxes
 *  - footer text + page number via bottom margin boxes (`counter(page)`)
 */
export function printPageCss({ guide, tokens }: { guide: Guide; tokens: ThemeTokens }): string {
  const band = `background: linear-gradient(to bottom, ${tokens.primary} 0, ${tokens.primary} 0.1in, transparent 0.1in); content: '';`;
  const footFont = `font-family: 'Plex Cond', 'Guide Symbols', sans-serif; font-size: 6.6pt; color: ${tokens.heading}; vertical-align: middle;`;
  return `
@page {
  size: Letter;
  margin: 0.36in 0.42in 0.42in;
  background: ${tokens.page};
  @top-left-corner { ${band} }
  @top-center { ${band} width: 100%; }
  @top-right-corner { ${band} }
  @bottom-left { content: ${cssString(footerText(guide))}; ${footFont} text-align: left; white-space: nowrap; }
  @bottom-right { content: "p. " counter(page); ${footFont} text-align: right; }
}
html, body {
  margin: 0;
  padding: 0;
  background: ${tokens.page};
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
`;
}
