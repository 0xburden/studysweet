import type { Browser } from 'playwright-core';

type State = { browser?: Browser; launching?: Promise<Browser> };
const g = globalThis as unknown as { __studysweetBrowser?: State };
const state: State = (g.__studysweetBrowser ??= {});

/** One lazily launched Chromium, reused across renders. */
export async function getBrowser(): Promise<Browser> {
  if (state.browser?.isConnected()) return state.browser;
  if (!state.launching) {
    state.launching = (async () => {
      const { chromium } = await import('playwright-core');
      const b = await chromium.launch({ args: ['--disable-dev-shm-usage', '--font-render-hinting=none'] });
      b.on('disconnected', () => {
        if (state.browser === b) state.browser = undefined;
      });
      state.browser = b;
      return b;
    })().finally(() => {
      state.launching = undefined;
    });
  }
  return state.launching;
}

export function browserStatus(): 'ready' | 'cold' {
  return state.browser?.isConnected() ? 'ready' : 'cold';
}

export async function closeBrowser() {
  const b = state.browser;
  state.browser = undefined;
  await b?.close().catch(() => {});
}
