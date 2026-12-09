import { loadEnv } from './env';

/** Runs once at server start: validate env (fail fast) and wire graceful shutdown. */
export async function registerNode() {
  try {
    loadEnv();
  } catch (err) {
    console.error(`\n${(err as Error).message}\n`);
    process.exit(1);
  }
  const g = globalThis as unknown as { __studysweetBooted?: boolean };
  if (g.__studysweetBooted) return;
  g.__studysweetBooted = true;

  const shutdown = async (signal: string) => {
    console.log(`[studysweet] ${signal}: stopping new jobs, aborting running ones, closing Chromium`);
    const [{ stopAccepting }, { allJobs }, { closeBrowser }] = await Promise.all([
      import('./jobs/queue'),
      import('./jobs/store'),
      import('./render/browser'),
    ]);
    stopAccepting();
    for (const job of allJobs()) job.abort.abort(new Error('Server shutting down'));
    await closeBrowser();
    process.exit(0);
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));
}
