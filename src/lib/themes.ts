import type { ThemeName } from './config';

export type ThemeTokens = {
  page: string;
  text: string;
  primary: string;
  onPrimary: string;
  tableHead: string;
  heading: string;
  tint: string;
  border: string;
  zebra: string;
};

/**
 * Built-in themes. `pink` is exact from the hand-made guides. `light` and
 * `dark` are tuned so body text, headings, and header text pass WCAG AA.
 * Adding a theme = adding one entry here (CSS variables are generated from it).
 */
export const THEME_TOKENS: Record<ThemeName, ThemeTokens> = {
  pink: {
    page: '#FFFFFF',
    text: '#2B1A23',
    primary: '#D63384',
    onPrimary: '#FFFFFF',
    tableHead: '#8E1B55',
    heading: '#8E1B55',
    tint: '#FDE7F1',
    border: '#F7C6DC',
    zebra: '#FFF5F9',
  },
  light: {
    page: '#FFFFFF',
    text: '#111827',
    primary: '#1F2937',
    onPrimary: '#FFFFFF',
    tableHead: '#374151',
    heading: '#111827',
    tint: '#F3F4F6',
    border: '#D1D5DB',
    zebra: '#F9FAFB',
  },
  dark: {
    page: '#0F1115',
    text: '#E5E7EB',
    primary: '#3730A3',
    onPrimary: '#F9FAFB',
    tableHead: '#272F45',
    heading: '#A5B4FC',
    tint: '#1A1F2B',
    border: '#2E3442',
    zebra: '#151922',
  },
};

export const THEME_LABELS: Record<ThemeName, string> = {
  pink: 'Pink',
  light: 'Light',
  dark: 'Dark',
};

const kebab = (s: string) => s.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);

/** CSS custom properties for a theme, e.g. { '--g-page': '#fff', ... }. */
export function themeVars(theme: ThemeName): Record<string, string> {
  const t = THEME_TOKENS[theme];
  return Object.fromEntries(Object.entries(t).map(([k, v]) => [`--g-${kebab(k)}`, v]));
}

/** `[data-theme="x"] { --g-…: … }` blocks for every theme. */
export function themeCss(): string {
  return (Object.keys(THEME_TOKENS) as ThemeName[])
    .map((name) => {
      const body = Object.entries(themeVars(name))
        .map(([k, v]) => `${k}:${v};`)
        .join('');
      return `[data-theme="${name}"]{${body}}`;
    })
    .join('\n');
}

// --- WCAG helpers (used by unit tests to keep themes accessible) ---
function channel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}
export function luminance(hex: string): number {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
export function contrast(a: string, b: string): number {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}
