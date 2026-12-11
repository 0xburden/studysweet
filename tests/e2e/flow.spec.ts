import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { createJobViaApi, freshIp, lecturePdf, waitForJob } from './helpers';

test.describe('study guide flow (mock LLM)', () => {
  test('upload → progress → viewer → PDF → quiz → JSON round-trip', async ({ page, browser }) => {
    const ip = freshIp();
    await page.context().setExtraHTTPHeaders({ 'X-Forwarded-For': ip });
    const consoleErrors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text());
    });

    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Make a study guide' })).toBeVisible();
    await page.getByTestId('theme-dark').click();
    // The whole site follows the chosen guide theme, and it survives a reload
    await expect(page.locator('html')).toHaveAttribute('data-app-theme', 'dark');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-app-theme', 'dark');
    await expect(page.getByTestId('theme-dark')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('file-input').setInputFiles([
      { name: 'CKD.pdf', mimeType: 'application/pdf', buffer: await lecturePdf('CKD') },
      { name: 'Proteinuria.pdf', mimeType: 'application/pdf', buffer: await lecturePdf('Proteinuria') },
    ]);
    await expect(page.getByTestId('file-row')).toHaveCount(2);
    await page.getByTestId('generate').click();

    await page.waitForURL(/\/jobs\/[A-Za-z0-9]+\?theme=dark/);
    // Result screen
    await expect(page.getByTestId('viewer')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('notes-panel')).toBeVisible();
    await expect(page.getByTestId('notes-panel')).toContainText('Discrepancy');
    const viewer = page.getByTestId('viewer');
    await expect(viewer.locator('.g-doc')).toHaveAttribute('data-theme', 'dark');
    await expect(viewer.getByText('Learning objectives answered').first()).toBeVisible();
    await expect(viewer.locator('.g-mcq')).toHaveCount(30);
    await expect(viewer.getByText('Things to Remember: Night-Before Rapid Review')).toBeVisible();

    // Theme switch recolors instantly
    await page.getByTestId('theme-pink').click();
    await expect(viewer.locator('.g-doc')).toHaveAttribute('data-theme', 'pink');
    await expect(page.locator('html')).toHaveAttribute('data-app-theme', 'pink');

    // PDF download
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download-pdf').click()]);
    expect(download.suggestedFilename()).toMatch(/Study Guide\.pdf$/);
    const pdfPath = await download.path();
    expect(fs.readFileSync(pdfPath).subarray(0, 5).toString()).toBe('%PDF-');

    // Quiz
    await page.getByTestId('tab-quiz').click();
    await page.getByTestId('start-quiz').click();
    await expect(page.getByTestId('question-card')).toBeVisible();
    await page.keyboard.press('1');
    await expect(page.getByTestId('feedback')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Question 2 of 30')).toBeVisible();

    // Costs are never shown in the UI
    await expect(page.getByText(/\$\d/)).toHaveCount(0);

    // Export the quiz and reopen it on the standalone quiz page
    const [quizDl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download-quiz').click()]);
    expect(quizDl.suggestedFilename()).toMatch(/Quiz\.quiz\.json$/);
    const quizPath = await quizDl.path();
    const quizJson = JSON.parse(fs.readFileSync(quizPath, 'utf8'));
    expect(quizJson.kind).toBe('studysweet-quiz');
    expect(quizJson.lectures).toHaveLength(2);
    const ctxQ = await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': freshIp() } });
    const pq = await ctxQ.newPage();
    await pq.goto('/');
    await pq.getByTestId('import-input').setInputFiles(quizPath);
    await pq.waitForURL(/\/quiz$/);
    await expect(pq.getByTestId('quiz-title')).toBeVisible();
    await pq.getByTestId('start-quiz').click();
    await pq.keyboard.press('a');
    await expect(pq.getByTestId('feedback')).toBeVisible();
    // Reload keeps the quiz (session storage)
    await pq.reload();
    await expect(pq.getByTestId('quiz-page')).toBeVisible();
    // The quiz page can also open files directly
    await pq.goto('/quiz');
    await pq.getByTestId('quiz-file-input').setInputFiles(quizPath);
    await expect(pq.getByTestId('quiz-setup')).toBeVisible();
    await ctxQ.close();

    // Save .json and reopen it in a fresh context
    const [jsonDl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download-json').click()]);
    const jsonPath = await jsonDl.path();
    const ctx2 = await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': freshIp() } });
    const p2 = await ctx2.newPage();
    await p2.goto('/');
    await p2.getByTestId('import-input').setInputFiles(jsonPath);
    await p2.waitForURL(/\/saved/);
    await expect(p2.getByTestId('viewer').locator('.g-mcq')).toHaveCount(30);
    const [dl2] = await Promise.all([p2.waitForEvent('download'), p2.getByTestId('download-pdf').click()]);
    expect(dl2.suggestedFilename()).toMatch(/\.pdf$/);
    await ctx2.close();

    expect(consoleErrors.filter((e) => !/favicon/i.test(e))).toEqual([]);
  });

  test('quiz-only mode: switch, generate, quiz with notes, print, export', async ({ page }) => {
    await page.context().setExtraHTTPHeaders({ 'X-Forwarded-For': freshIp() });
    await page.goto('/');
    await page.getByTestId('output-quiz').click();
    await expect(page.getByRole('heading', { name: 'Make a practice quiz' })).toBeVisible();
    await page.getByTestId('options').locator('summary').click();
    await expect(page.getByText('Depth', { exact: true })).toHaveCount(0); // guide-only options hidden
    const count = page.getByTestId('mcq-count');
    await count.fill('60');
    await expect(count).toHaveValue('60');
    await count.fill('75');
    await expect(count).toHaveValue('60'); // capped
    await count.fill('12');
    await page.getByTestId('file-input').setInputFiles([
      { name: 'CKD.pdf', mimeType: 'application/pdf', buffer: await lecturePdf('CKD') },
      { name: 'Proteinuria.pdf', mimeType: 'application/pdf', buffer: await lecturePdf('Proteinuria') },
    ]);
    await expect(page.getByTestId('generate')).toHaveText('Generate quiz');
    await page.getByTestId('generate').click();

    // Opens on the quiz; notes & flags are available before starting
    await expect(page.getByTestId('quiz-setup')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('tab-quiz')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('quiz-notes')).toContainText('Discrepancy');
    await expect(page.getByTestId('download-json')).toHaveCount(0);
    await expect(page.getByText('Start (24 questions)')).toBeVisible();

    // Finish a 1-lecture quiz quickly: deselect lecture 2, answer everything
    await page.getByTestId('quiz-setup').getByRole('checkbox').nth(1).uncheck();
    await page.getByTestId('start-quiz').click();
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('1');
      await page.keyboard.press('Enter');
    }
    await expect(page.getByTestId('score-summary')).toBeVisible();
    await expect(page.getByTestId('quiz-notes')).toBeVisible(); // notes again at the end

    // Print view: questions + answer key only, and a PDF
    await page.getByTestId('tab-viewer').click();
    await expect(page.getByTestId('tab-viewer')).toHaveText('Print view');
    const viewer = page.getByTestId('viewer');
    await expect(viewer.locator('.g-mcq')).toHaveCount(24);
    await expect(viewer.getByText('Learning objectives answered')).toHaveCount(0);
    await expect(viewer.getByText(/Answer key/).first()).toBeVisible();
    const [pdf] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download-pdf').click()]);
    expect(pdf.suggestedFilename()).toMatch(/\.pdf$/);

    // Export → reopen on /quiz, notes travel with it
    const [quizDl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download-quiz').click()]);
    const quizJson = JSON.parse(fs.readFileSync(await quizDl.path(), 'utf8'));
    expect(quizJson.title).toMatch(/Practice Quiz/);
    expect(quizJson.lectures[0].notes.length).toBeGreaterThan(0);
    await page.goto('/quiz');
    await page.getByTestId('quiz-file-input').setInputFiles(await quizDl.path());
    await expect(page.getByTestId('quiz-notes')).toContainText('Discrepancy');
  });

  test('quiz navigation: no skipping, back/jump read-only, exam mode can change answers', async ({ page }) => {
    await page.context().setExtraHTTPHeaders({ 'X-Forwarded-For': freshIp() });
    await page.goto('/');
    await page.getByTestId('output-quiz').click();
    await page.getByTestId('file-input').setInputFiles([{ name: 'CKD.pdf', mimeType: 'application/pdf', buffer: await lecturePdf('CKD') }]);
    await page.getByTestId('generate').click();
    await expect(page.getByTestId('quiz-setup')).toBeVisible({ timeout: 30_000 });

    // Feedback mode
    await page.getByTestId('start-quiz').click();
    await expect(page.getByTestId('next')).toBeDisabled(); // no skipping
    await expect(page.getByTestId('back')).toBeDisabled();
    await expect(page.getByTestId('question-card').locator('strong, em')).toHaveCount(0); // no emphasis in stem/options
    await page.getByTestId('option-A').click();
    await expect(page.getByTestId('feedback')).toBeVisible();
    await page.keyboard.press('Enter');
    await page.getByTestId('option-B').click();
    await page.getByTestId('next').click();
    await expect(page.getByTestId('question-position')).toContainText('Question 3 of 15');
    // Jump back to an answered question: read-only, with feedback
    await page.getByTestId('jump-input').fill('1');
    await page.getByTestId('jump-go').click();
    await expect(page.getByTestId('question-position')).toContainText('Question 1 of 15');
    await expect(page.getByTestId('feedback')).toBeVisible();
    await expect(page.getByTestId('option-C')).toBeDisabled();
    // Can't jump past the open question
    await page.getByTestId('jump-input').fill('9');
    await page.getByTestId('jump-go').click();
    await expect(page.getByTestId('jump-error')).toContainText('Only questions 1–3');
    await expect(page.getByTestId('question-position')).toContainText('Question 1 of 15');
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('question-position')).toContainText('Question 2 of 15');
    await page.getByTestId('resume').click();
    await expect(page.getByTestId('question-position')).toContainText('Question 3 of 15');
    await expect(page.getByTestId('feedback')).toHaveCount(0);

    // Exam mode: no feedback, answers can change, score at the end
    await page.getByTestId('tab-viewer').click();
    await page.getByTestId('tab-quiz').click();
    await page.getByTestId('exam-mode').check();
    await page.getByTestId('start-quiz').click();
    await expect(page.getByText('Exam mode')).toBeVisible();
    await page.keyboard.press('1');
    await expect(page.getByTestId('feedback')).toHaveCount(0);
    await expect(page.getByTestId('option-A')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('2');
    await expect(page.getByTestId('option-B')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('option-A')).toHaveAttribute('aria-pressed', 'false');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('3'); // change an earlier answer
    await expect(page.getByTestId('option-C')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('ArrowRight');
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press('4');
      await page.keyboard.press('Enter');
    }
    await expect(page.getByTestId('score-summary')).toBeVisible();
  });

  test('perFile mode yields one guide per PDF', async ({ request }) => {
    const ip = freshIp();
    const res = await createJobViaApi(
      request,
      ip,
      [
        { name: 'a.pdf', buffer: await lecturePdf('A') },
        { name: 'b.pdf', buffer: await lecturePdf('B') },
      ],
      { mode: 'perFile', mcqsPerLecture: 10 },
    );
    expect(res.status()).toBe(202);
    const job = await waitForJob(request, (await res.json()).jobId);
    expect(job.status).toBe('done');
    expect(job.guides).toHaveLength(2);
    for (const g of job.guides) {
      expect(g.lectures).toHaveLength(1);
      expect(g.lectures[0].mcqs).toHaveLength(10);
    }
  });

  test('a 200-page deck goes through the chunk + merge path; 201 pages is rejected', async ({ request }) => {
    const ip = freshIp();
    const ok = await createJobViaApi(request, ip, [{ name: 'long.pdf', buffer: await lecturePdf('Long', 200) }]);
    expect(ok.status()).toBe(202);
    const job = await waitForJob(request, (await ok.json()).jobId);
    expect(job.status).toBe('done');
    expect(job.progress.lectures[0].pages).toBe(200);
    // mock: 4 chunk calls + merge + 4 verify calls, 1000 input tokens each
    expect(job.usage.inputTokens).toBe(9000);
    const tooLong = await createJobViaApi(request, freshIp(), [{ name: 'huge.pdf', buffer: await lecturePdf('Huge', 201) }]);
    expect(tooLong.status()).toBe(413);
    expect((await tooLong.json()).error.message).toMatch(/201 pages; the limit is 200/);
  });

  test('cancel stops a running job', async ({ request }) => {
    const ip = freshIp();
    const res = await createJobViaApi(request, ip, [
      { name: 'a.pdf', buffer: await lecturePdf('A') },
      { name: 'b.pdf', buffer: await lecturePdf('B') },
      { name: 'c.pdf', buffer: await lecturePdf('C') },
    ]);
    const { jobId } = await res.json();
    expect((await request.delete(`/api/jobs/${jobId}`)).status()).toBe(204);
    const job = await waitForJob(request, jobId);
    expect(job.status).toBe('canceled');
  });
});

test.describe('guards and errors', () => {
  test('5th job in an hour from one IP gets a readable 429', async ({ request }) => {
    const ip = freshIp();
    const pdf = await lecturePdf('L');
    for (let i = 0; i < 4; i++) {
      const res = await createJobViaApi(request, ip, [{ name: `l${i}.pdf`, buffer: pdf }]);
      expect(res.status(), `job ${i + 1}`).toBe(202);
      await waitForJob(request, (await res.json()).jobId);
    }
    const res = await createJobViaApi(request, ip, [{ name: 'l5.pdf', buffer: pdf }]);
    expect(res.status()).toBe(429);
    const body = await res.json();
    expect(body.error.code).toBe('rate_limited');
    expect(body.error.message).toMatch(/limit of 4 study guides per hour/);
  });

  test('rejects non-PDFs by magic bytes with 415', async ({ request }) => {
    const res = await createJobViaApi(request, freshIp(), [{ name: 'fake.pdf', buffer: Buffer.from('hello, not a pdf') }]);
    expect(res.status()).toBe(415);
    expect((await res.json()).error.message).toMatch(/not a PDF/);
  });

  test('only one concurrent job per IP', async ({ request }) => {
    const ip = freshIp();
    const pdf = await lecturePdf('L');
    const first = await createJobViaApi(request, ip, [{ name: 'a.pdf', buffer: pdf }, { name: 'b.pdf', buffer: pdf }, { name: 'c.pdf', buffer: pdf }]);
    expect(first.status()).toBe(202);
    const second = await createJobViaApi(request, ip, [{ name: 'a.pdf', buffer: pdf }]);
    expect(second.status()).toBe(429);
    expect((await second.json()).error.message).toMatch(/already have a study guide in progress/);
    await waitForJob(request, (await first.json()).jobId);
  });

  test('simultaneous uploads from one IP: only one is accepted', async ({ request }) => {
    const ip = freshIp();
    const pdf = await lecturePdf('L', 40);
    const [a, b] = await Promise.all([
      createJobViaApi(request, ip, [{ name: 'a.pdf', buffer: pdf }]),
      createJobViaApi(request, ip, [{ name: 'b.pdf', buffer: pdf }]),
    ]);
    expect([a.status(), b.status()].sort()).toEqual([202, 429]);
    const ok = a.status() === 202 ? a : b;
    await waitForJob(request, (await ok.json()).jobId);
  });

  test('only the creating browser can cancel a job', async ({ request, playwright, baseURL }) => {
    const ip = freshIp();
    const res = await createJobViaApi(request, ip, [{ name: 'a.pdf', buffer: await lecturePdf('A') }, { name: 'b.pdf', buffer: await lecturePdf('B') }]);
    const { jobId } = await res.json();
    const stranger = await playwright.request.newContext({ baseURL });
    expect((await stranger.delete(`/api/jobs/${jobId}`)).status()).toBe(403);
    expect((await stranger.get(`/api/jobs/${jobId}`)).status()).toBe(200);
    await stranger.dispose();
    await waitForJob(request, jobId);
  });

  test('quiz page without a file shows the picker and rejects bad files', async ({ page }) => {
    await page.goto('/quiz');
    await expect(page.getByRole('heading', { name: 'Take a quiz' })).toBeVisible();
    await page.getByTestId('quiz-file-input').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"a":1}') });
    await expect(page.getByText('not a study guide or quiz saved from this app')).toBeVisible();
  });

  test('expired job shows a friendly page', async ({ page }) => {
    await page.goto('/jobs/doesnotexist1');
    await expect(page.getByTestId('job-missing')).toContainText('expired or the server restarted');
  });

  test('print route is token-gated', async ({ request }) => {
    const res = await request.get('/print/anything?token=1.bad');
    expect(res.status()).toBe(404);
  });

  test('health and limits', async ({ request }) => {
    expect(await (await request.get('/api/health')).json()).toMatchObject({ ok: true });
    const limits = await (await request.get('/api/limits', { headers: { 'X-Forwarded-For': freshIp() } })).json();
    expect(limits).toMatchObject({ jobsRemainingThisHour: 4, maxFiles: 10, maxFileMb: 50 });
  });
});
