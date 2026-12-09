import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { THEMES } from '@/lib/config';
import { contrast, THEME_TOKENS, themeVars } from '@/lib/themes';

const css = fs.readFileSync(path.resolve(__dirname, '../../src/app/guide.css'), 'utf8');

describe('themes', () => {
  it.each(THEMES)('%s: guide.css variables match themes.ts', (name) => {
    const block = new RegExp(`\\[data-theme='${name}'\\]\\s*\\{([^}]*)\\}`).exec(css)?.[1];
    expect(block).toBeTruthy();
    for (const [k, v] of Object.entries(themeVars(name))) {
      expect(block!.toLowerCase()).toContain(`${k}: ${v.toLowerCase()}`);
    }
  });

  it.each(THEMES)('%s: passes WCAG AA for text pairs', (name) => {
    const t = THEME_TOKENS[name];
    expect(contrast(t.text, t.page)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t.text, t.zebra)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t.text, t.tint)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t.heading, t.page)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t.heading, t.tint)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t.onPrimary, t.tableHead)).toBeGreaterThanOrEqual(4.5);
    // Banner titles are large bold text (AA large = 3:1); pink is the exact hand-made value.
    expect(contrast(t.onPrimary, t.primary)).toBeGreaterThanOrEqual(3);
  });
});
