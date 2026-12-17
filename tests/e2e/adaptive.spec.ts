import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { freshIp, lecturePdf } from './helpers';

/** Answer every question in a running quiz by pressing `key` (feedback or exam mode). */
async function answerAll(page: Page, key: string) {
  for (let guard = 0; guard < 80; guard++) {
    if (await page.getByTestId('score-summary').isVisible()) return;
    await page.keyboard.press(key);
    await page.keyboard.press('Enter');
  }
  throw new Error('quiz did not finish');
}

test.describe('adaptive learning (mock LLM)', () => {
  test('assess → objective review → targeted fresh questions → progress over time → manage history', async ({ page }) => {
    await page.context().setExtraHTTPHeaders({ 'X-Forwarded-For': freshIp() });
    const consoleErrors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text());
    });

    await page.goto('/');
    await page.getByTestId('file-input').setInputFiles([{ name: 'CKD.pdf', mimeType: 'application/pdf', buffer: await lecturePdf('CKD') }]);
    await page.getByTestId('generate').click();
    await expect(page.getByTestId('viewer')).toBeVisible({ timeout: 30_000 });

    // Before any assessment: targeted/retention need evidence first.
    await page.getByTestId('tab-progress').click();
    await expect(page.getByTestId('profile-empty')).toBeVisible();
    await expect(page.getByTestId('count-unassessed')).toContainText('4');

    // 1. Baseline: comprehensive assessment (always pick A → mostly wrong).
    await page.getByTestId('tab-quiz').click();
    await expect(page.getByTestId('mode-comprehensive')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('mode-targeted')).toBeDisabled();
    await expect(page.getByTestId('mode-retry')).toBeDisabled();
    await page.getByTestId('exam-mode').check();
    await page.getByTestId('start-quiz').click();
    await answerAll(page, '1');

    // 2. Actionable results: per-objective breakdown and a review sheet with links into the guide.
    await expect(page.getByTestId('objective-breakdown')).toBeVisible();
    await expect(page.getByTestId('objective-breakdown').locator('[data-status]').first()).toBeVisible();
    await expect(page.getByTestId('review-sheet')).toBeVisible();
    await page.getByTestId('open-in-guide').first().click();
    await expect(page.getByTestId('tab-viewer')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('tr.review-flash')).toHaveCount(1);
    await expect(page.locator('tr.review-flash')).toBeInViewport();
    // The results are still there when you come back from the guide.
    await page.getByTestId('tab-quiz').click();
    await expect(page.getByTestId('review-sheet')).toBeVisible();
    await page.keyboard.press('1'); // no hidden quiz is listening to keys
    await expect(page.getByTestId('score-summary')).toBeVisible();

    // 3. Knowledge profile: weak objectives listed first.
    await page.getByTestId('tab-progress').click();
    await expect(page.getByTestId('profile-summary')).toContainText('1 assessment');
    await expect(page.getByTestId('review-priorities')).toBeVisible();

    // 4. Targeted assessment: every question was seen, so all are newly written (mock LLM) and labeled as such.
    await page.getByTestId('profile-targeted').click();
    await expect(page.getByTestId('mode-targeted')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('plan-summary')).toContainText('newly written');
    await page.getByTestId('start-quiz').click();
    await expect(page.getByTestId('question-card')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('question-card')).toContainText('new practice question');
    await answerAll(page, '2');
    await expect(page.getByTestId('score-summary')).toBeVisible();

    // 5. Retry missed: counted as repeat practice.
    await page.getByTestId('retry-missed').click();
    await answerAll(page, '3');
    await expect(page.getByTestId('repeat-note')).toBeVisible();

    // Progress over time shows each assessment and separates new-question scores from repeats.
    await page.getByTestId('tab-progress').click();
    await expect(page.getByTestId('profile-summary')).toContainText('3 assessments');
    await expect(page.getByTestId('progress-over-time')).toContainText('Targeted');
    await expect(page.getByTestId('progress-over-time')).toContainText('repeats only');

    // Progress survives a reload (localStorage) and is listed on /progress.
    await page.goto('/progress');
    await expect(page.getByTestId('objective-table')).toBeVisible();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-progress').click()]);
    expect(dl.suggestedFilename()).toMatch(/\.progress\.json$/);
    const exported = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
    expect(exported.kind).toBe('studysweet-progress');
    expect(exported.sessions).toHaveLength(3);
    expect(JSON.stringify(exported)).not.toMatch(/%PDF|Precise answer/);

    page.once('dialog', (d) => d.accept());
    await page.getByTestId('delete-progress').click();
    await expect(page.getByTestId('progress-empty')).toBeVisible();
    await page.getByTestId('import-progress').setInputFiles(await dl.path());
    await expect(page.getByTestId('progress-message')).toContainText('Imported');
    await expect(page.getByTestId('objective-table')).toBeVisible();
    // Importing the same file again merges without double counting.
    await page.getByTestId('import-progress').setInputFiles(await dl.path());
    const again = await page.evaluate(() => JSON.parse(localStorage.getItem('studysweet:progress') ?? '{}'));
    expect(again.attempts).toHaveLength(exported.attempts.length);
    // A damaged file is rejected with a readable message.
    await page.getByTestId('import-progress').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"kind":"studysweet-progress","version":1}') });
    await expect(page.getByTestId('progress-message')).toContainText('damaged');

    expect(consoleErrors.filter((e) => !/favicon/i.test(e))).toEqual([]);
  });

  test('practice API validates input and limits requests', async ({ request }) => {
    const ip = freshIp();
    const post = (data: unknown) => request.post('/api/practice', { headers: { 'X-Forwarded-For': ip }, data });
    const bad = await post({ mode: 'targeted', lectures: [], targets: [] });
    expect(bad.status()).toBe(400);
    expect((await bad.json()).error.code).toBe('invalid');
    const ok = await post({
      mode: 'targeted',
      lectures: [{ title: 'CKD', reference: 'IRIS staging uses creatinine and SDMA.' }],
      targets: [{ objectiveId: 'o_abc123', lecture: 0, objective: 'Apply IRIS staging', count: 2 }],
      avoid: [],
    });
    expect(ok.status()).toBe(200);
    const body = await ok.json();
    expect(body.questions).toHaveLength(2);
    expect(body.questions[0]).toMatchObject({ objectiveId: 'o_abc123', options: expect.any(Array) });
    const huge = await request.post('/api/practice', {
      headers: { 'X-Forwarded-For': ip, 'Content-Type': 'application/json' },
      data: 'x'.repeat(1100 * 1024),
    });
    expect(huge.status()).toBe(413);
  });
});
