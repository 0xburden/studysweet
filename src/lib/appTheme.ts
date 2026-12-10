'use client';

import { useSyncExternalStore } from 'react';
import { THEMES, type ThemeName } from './config';
import { APP_THEME_KEY, THEME_COLOR } from './appThemeShared';

export { APP_THEME_KEY, THEME_COLOR };

/**
 * The site-wide theme. It is the same choice as the study guide's theme:
 * picking pink / light / dark anywhere recolors the whole app and is used for
 * the next PDF. Stored in localStorage and mirrored on <html data-app-theme>.
 */
const EVENT = 'studysweet:theme';

const isTheme = (v: unknown): v is ThemeName => typeof v === 'string' && (THEMES as readonly string[]).includes(v);

function read(): ThemeName {
  if (typeof document === 'undefined') return 'pink';
  const attr = document.documentElement.dataset.appTheme;
  return isTheme(attr) ? attr : 'pink';
}

export function setAppTheme(theme: ThemeName) {
  document.documentElement.dataset.appTheme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[theme]);
  try {
    localStorage.setItem(APP_THEME_KEY, theme);
  } catch {
    // storage unavailable: the theme still applies for this page view
  }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  window.addEventListener('storage', cb); // other tabs
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener('storage', cb);
  };
}

/** Current app theme (server render assumes pink; the pre-paint script sets the real one). */
export function useAppTheme(): ThemeName {
  return useSyncExternalStore(subscribe, read, () => 'pink');
}

