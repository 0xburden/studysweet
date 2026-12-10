import type { ThemeName } from './config';

/** Shared (server + client) constants for the site-wide theme. */
export const APP_THEME_KEY = 'studysweet:theme';

export const THEME_COLOR: Record<ThemeName, string> = { pink: '#d63384', light: '#1f2937', dark: '#0f1115' };

/**
 * Inline <head> script: apply the saved theme before first paint (no flash),
 * and follow theme changes made in other tabs.
 */
export const APP_THEME_BOOT_SCRIPT = `(function(){var ok=function(t){return t==='pink'||t==='light'||t==='dark'};try{var t=localStorage.getItem('${APP_THEME_KEY}');if(ok(t)){document.documentElement.dataset.appTheme=t;}}catch(e){}window.addEventListener('storage',function(e){if(e.key==='${APP_THEME_KEY}'&&ok(e.newValue)){document.documentElement.dataset.appTheme=e.newValue;}});})();`;
