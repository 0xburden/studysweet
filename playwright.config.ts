import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 3100);

/**
 * E2E against the production standalone build with the mock LLM
 * (no network, no cost). Each test sends its own X-Forwarded-For so
 * per-IP limits don't interfere between tests.
 */
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'retain-on-failure',
    acceptDownloads: true,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: process.env.E2E_SKIP_BUILD ? 'sh scripts/start-standalone.sh' : 'pnpm build && sh scripts/start-standalone.sh',
    url: `http://127.0.0.1:${PORT}/api/health`,
    timeout: 240_000,
    reuseExistingServer: false,
    env: {
      ...(process.env as Record<string, string>),
      NODE_ENV: 'production',
      PORT: String(PORT),
      HOSTNAME: '127.0.0.1',
      LLM_PROVIDER: 'mock',
      MOCK_DELAY_MS: '150',
      RENDER_SECRET: 'e2e-secret-not-for-production',
      TRUST_PROXY: 'true',
      JOBS_PER_IP_PER_HOUR: '4',
    },
  },
});
