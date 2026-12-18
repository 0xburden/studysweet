# StudySweet

StudySweet turns one or more lecture PDFs into a compact, themed study guide for exam prep:

- learning objectives answered precisely, including the numbers, doses, and cutoffs
- key tables, worked cases, clinical pearls with exam traps, and a "Know for the exam" box
- practice MCQs for each lecture, with a balanced answer key
- a rapid-review page for the night before
- a **Notes & flags** panel that lists every correction, discrepancy, addition beyond the slides, and unreadable slide

You can read the guide in the browser, download it as a PDF (pink, light, or dark theme), quiz yourself on the MCQs, and track which learning objectives you know. Saving it as `.json` lets you reopen it later. The server keeps nothing for long: no database, no accounts, and results expire after about 2 hours.

**Stack:** Next.js (App Router), React, TypeScript, Tailwind CSS v4, TanStack Query, the Vercel AI SDK (Anthropic by default, with OpenAI and OpenAI-compatible adapters), zod, and Playwright/Chromium for PDF rendering.

## Contents

- [Quick start](#quick-start-no-api-key-needed)
- [Features](#features)
- [Using a real model](#using-a-real-model)
- [How it works](#how-it-works)
- [Limits and statelessness](#limits-and-statelessness)
- [Deploying (Dokploy)](#deploying-dokploy)
- [Development](#development)

## Quick start (no API key needed)

You need Node 24 or later and pnpm 11. The exact pnpm version is pinned in `package.json`.

```bash
pnpm install
pnpm exec playwright install chromium   # headless Chromium for PDF rendering
cp .env.example .env.local              # LLM_PROVIDER=mock by default
pnpm dev
```

Open http://localhost:3000, add any PDFs, and click **Generate**. With `LLM_PROVIDER=mock`, the app doesn't call a model. It serves a fixture guide from `tests/mock-guides/` instead (`MOCK_GUIDE=renal` or `fiv`), so it costs nothing and needs no network.

## Features

### Study guides

The home page has these generation options:

- one combined guide, or one guide per PDF
- depth (quick, standard, or deep)
- which sections to include
- MCQs per lecture (default 15, up to 30)
- the subject and exam style
- custom instructions
- an optional verify pass

Some options only affect how the guide looks: theme, density, MCQ columns (1 or 2), and whether the answer key is included. Changing them after generation only re-renders the PDF, so it costs no tokens.

The theme you pick recolors **the whole site**, not just the guide. Your browser remembers the choice and uses it for the next PDF.

### Quiz-only mode

Use the switch on the home page to choose quiz-only mode. It turns the same PDFs into practice questions only, with no study-guide sections.

- You get up to 60 questions per lecture, spread across the lecture's objectives, with rationales. The verify pass re-checks every answer.
- You can make one combined quiz or one per PDF.
- The result opens straight into the quiz. **Print view** gives a printable PDF of the questions and the answer key.
- **Navigation:** Back (←) and "Go to #" let you revisit answered questions read-only. You can't skip ahead. **Exam mode** (a checkbox on the start screen) hides feedback until the end and lets you change answers until you finish.
- **No giveaway formatting:** Questions and options never use bold or italics, because emphasis can give the answer away. Rationales keep their formatting. This is enforced when questions are generated, and again when older saved files are displayed. The prompt also asks for options of similar length and detail.
- **Notes & flags** appear before and after the quiz, and are included in the exported `.quiz.json`. They cover slide discrepancies, corrections, and objectives that have no question.

### Saving and reopening

| File | What it holds | Where to open it |
|---|---|---|
| `.json` | the whole guide | "Open a saved guide or quiz" on the home page, or `/quiz` to quiz on its MCQs |
| `.quiz.json` (**Export quiz**) | practice questions with answers, rationales, objective names, and notes, but not the guide's answers | the same places |
| `.progress.json` | your learning progress | the **Progress** page (`/progress`) |

Reopened files run entirely in the browser, with no server state and no AI cost. The PDF download for a saved guide goes through `POST /api/render`, which uses no LLM.

### Adaptive practice and progress

Quizzes track **learning objectives**. That way you can see what you know, what needs work, and whether you're improving.

- **Assessment types** (on the quiz start screen):
  - *Comprehensive* covers every objective and prefers questions you haven't answered yet.
  - *Targeted* gives fresh questions on your weakest objectives, plus a few on strong ones to catch forgetting.
  - *Retry missed* repeats the questions you got wrong.
  - *Retention* gives fresh questions on objectives you've already shown you know.
- **After a quiz** you see:
  - your score;
  - how each objective went;
  - a review sheet of missed questions grouped by objective, with "Open in guide" links to that objective in the viewer.
- **Progress tab:** Objectives fall into five groups: *needs reinforcement*, *not enough evidence*, *understanding shown*, *due for a retention check*, and *not assessed yet*. The tab also lists what to review first and shows your scores over time.

**How progress is measured.** The scoring code is in `src/lib/learning/mastery.ts`. It's deterministic and uses no AI.

- **First-time questions** count as independent evidence.
- **Repeats** (retries, re-runs) count a quarter as much.
- **No single answer decides.** One answer never counts as mastery or failure. An objective counts as understood only after at least 3 independent questions with a consistently high success rate.
- **Recent sessions count more**, so both improvement and forgetting show up.
- **Retention checks:** An understood objective comes due for a retention check after 7 days. The interval doubles with each check you pass, up to 8 weeks.

**Fresh questions** (`POST /api/practice`). When you run out of unseen questions, the server writes up to 12 new ones for the chosen objectives. It writes them from the *guide's text*, because the PDFs are deleted after generation. A verify pass then checks each question for:

- a correct answer;
- testing the right objective;
- exactly one defensible answer;
- plausible distractors;
- complete assumptions;
- consistency with the guide.

A deterministic filter then drops questions that are near-duplicates of ones you've already seen. The new questions are labeled "new practice question". They never appear in the guide or the PDF, so their answers aren't exposed before you take them.

Each IP is limited to `PRACTICE_PER_IP_PER_HOUR` requests (default 20), with one request at a time. These requests also count against the daily spend cap.

**Stable ids.** Each objective and question gets an id derived from its content. An objective's id comes from the lecture title and objective text. A question's id comes from its stem and correct answer. Because of this, progress survives export and import, re-shuffled answers, and regenerating from the same slides. Older `.json` and `.quiz.json` files get the same ids when they're loaded.

**Where progress is stored.** Progress is stored only in your browser (`localStorage`), never on the server. It holds:

- objective names;
- a short copy of each question you've answered, so new questions can differ from them;
- whether each answer was right or wrong;
- session summaries;
- the practice questions that were generated for you.

It never holds PDFs or guide content.

When the server writes new questions, that one request sends the guide text for the chosen objectives and the questions you've already seen. The server keeps none of it.

On the **Progress** page (`/progress`) you can:

- export your progress;
- import it (it's merged with existing progress and never double-counted);
- delete it.

Each guide's Progress tab can also reset just that guide's objectives.

## Using a real model

The only required setting is the API key:

```bash
LLM_PROVIDER=anthropic               # the default
ANTHROPIC_API_KEY=sk-ant-...
```

Everything else has a default:

| Setting | Default | Notes |
|---|---|---|
| `LLM_MODEL` | `claude-sonnet-5-5` | Any model id the provider accepts. Required for the OpenAI providers. |
| `LLM_VERIFY_MODEL` | same as `LLM_MODEL` | An optional cheaper model for the verify pass, e.g. `claude-haiku-5-5`. |
| `DAILY_SPEND_CAP_USD` | `10` | Per UTC day. |
| Model prices | looked up automatically | See **Pricing** below. |

All environment variables are validated at startup, with readable errors. [`.env.example`](.env.example) lists every variable with its default.

### Other providers

- **OpenAI:** Set `LLM_PROVIDER=openai`, `OPENAI_API_KEY`, and `LLM_MODEL`. PDFs are sent natively. If your model can't read PDFs, set `PDF_INPUT_MODE=text+images`.
- **OpenAI-compatible (self-hosted):** Set `LLM_PROVIDER=openai-compatible`, `OPENAI_COMPATIBLE_BASE_URL`, and `LLM_MODEL`. Add `OPENAI_COMPATIBLE_API_KEY` if your server needs one.
  - Text is extracted page by page.
  - Pages with a missing or garbled text layer are rasterized to PNG and sent as images.
  - With `PDF_INPUT_MODE=text`, those pages are marked unreadable instead.

### Pricing

Model prices for the spend cap come from the public [Vercel AI Gateway price list](https://ai-gateway.vercel.sh/v1/models). The server looks them up at startup and then once a day.

- Tiered prices are applied according to request size. The verify model is priced separately.
- These are the Gateway's published prices. They normally match the provider's list prices, but that isn't guaranteed.
- To override the lookup for `LLM_MODEL`, set `PRICE_INPUT_PER_MTOK` and `PRICE_OUTPUT_PER_MTOK`, and optionally `PRICE_CACHED_INPUT_PER_MTOK`.
- If the model id isn't in the list, the server refuses to start and shows a clear message.
- If the list can't be reached, the server still starts, but it refuses new jobs until prices load. It retries every minute.
- Mock and self-hosted models are treated as free unless you set prices.

### Model limits

At startup, the server reads each model's max output tokens and context window from Anthropic's models API (`claude-sonnet-5-5`: 128k output, 1M context). For other providers, or if the lookup fails, it falls back to conservative defaults (32k output, 200k context).

- Each call can produce up to the model's max output, capped at 64k tokens. The depth setting gives the model a target length instead.
- With a 1M context, Anthropic accepts up to 600 PDF pages per request, so any deck within the 200-page limit goes in one call. Only files over about 22 MB are split, because of the request size limit.
- If a response still hits the output limit, that lecture is redone in two calls: first the section without MCQs, then the MCQs. Each call gets the full budget.

### Prompt caching

`ANTHROPIC_PROMPT_CACHE=off|5m|1h` defaults to `off`. Measurements showed that a different structured-output schema invalidates Anthropic's prompt cache. Generate, split, and verify each use their own schema. One shared schema would be too large for Anthropic's structured-output grammar. So turning caching on would only add the cache-write premium.

## How it works

```
POST /api/jobs (PDFs + options)
  → inspect PDFs (magic bytes, encryption, page count, text-layer health)
  → rate limit / concurrency / spend-cap pre-flight
  → in-memory queue (MAX_CONCURRENT_JOBS)
      per lecture (2 in parallel):
        GENERATE  (one call per deck; over the model's page limit or ~22 MB → chunks + MERGE;
                   hit the output limit → split into section + MCQs calls)
        VERIFY    (re-checks numbers, recomputes math, JSON-pointer patches)
      COMBINE     (≥2 lectures: title, subtitle, cover table; text only)
      post-process (no LLM): strip HTML, remove em dashes, fix table rows,
                    drop ambiguous MCQs, assign letters with balanced answers (±1 of n/4)
  → guide JSON kept in memory for JOB_TTL_MINUTES
GET /api/jobs/:id/pdf → headless Chromium prints /print/:id (HMAC-token gated)
```

The model returns the correct answer and the distractors. **The server** shuffles the options and assigns the letters. The viewer and the PDF render the same React components (`src/components/guide/`) with the same CSS (`src/app/guide.css`), so the preview matches the download.

### Code map

| Path | What |
|---|---|
| `src/app/(app)/` | pages: home `/`, job result `/jobs/[id]`, reopened guide `/saved`, standalone quiz `/quiz`, `/progress` |
| `src/app/api/` | route handlers (see **API** below) |
| `src/app/print/[id]` | print-only route. The page band, footer, and page numbers use CSS `@page` margin boxes. |
| `src/components/guide/` | hook-free guide renderer, shared by the viewer and the print route |
| `src/components/` (other) | upload form, job progress, result tabs, quiz runner, progress views |
| `src/lib/` | config and guide schemas (zod), themes, rich-text markup, seeded shuffle, quiz logic, stable ids, saved-file parsing |
| `src/lib/learning/` | learner history (schema, merge, localStorage store), mastery model, adaptive selection, duplicate detection |
| `src/server/env.ts`, `boot.ts` | env validation, startup (price and model-limit lookup), graceful shutdown. Wired up through `src/instrumentation.ts`. |
| `src/server/pricing.ts`, `modelInfo.ts` | price list lookup, per-model output and context limits |
| `src/server/llm/` | provider adapters (AI SDK `streamText` + `Output.object`), mock adapter |
| `src/server/pipeline/` | generate, chunk/merge, verify + patch, combine, post-processing |
| `src/server/practice/` | fresh practice questions: generate → lint/dedupe → verify → letters + ids |
| `src/server/prompts/` | prompt templates (markdown, `{{var}}` placeholders, read at runtime) |
| `src/server/pdf/` | inspect, split, text extraction, rasterize |
| `src/server/jobs/`, `guard/`, `http/` | in-memory job store and queue; rate limit, spend cap, client IP, owner cookie; error responses |
| `src/server/render/` | Chromium singleton, print tokens, PDF rendering |
| `tests/unit/`, `tests/e2e/`, `tests/mock-guides/` | Vitest, Playwright, mock LLM fixtures |

### API

| Method | Path | Notes |
|---|---|---|
| POST | `/api/jobs` | Multipart `files` + `config` (JSON). Returns 202 `{ jobId, estimateUsd }`. |
| GET | `/api/jobs/:id` | Status, per-lecture progress, usage, and the guides when done. |
| DELETE | `/api/jobs/:id` | Cancels the job and aborts in-flight LLM calls. |
| GET | `/api/jobs/:id/pdf` | `?theme=&density=&includeAnswerKey=&mcqColumns=&guide=` |
| POST | `/api/practice` | `{ mode, lectures: [{ title, reference }], targets, avoid }` → fresh verified MCQs. No PDFs are needed and nothing is stored. |
| POST | `/api/render` | `{ bundle \| guide, guideIndex, render }` re-renders a saved guide with no LLM. |
| GET | `/api/limits` | The caller's remaining quota. |
| GET | `/api/health` | `{ ok, chromium, jobs, pricing }` |

Errors always have the shape `{ error: { code, message } }`. The UI shows the message to the user as is.

## Limits and statelessness

**Jobs and rate limits**

- Each IP can start `JOBS_PER_IP_PER_HOUR` jobs (default 4) and run 1 at a time. Across all users, up to `MAX_CONCURRENT_JOBS` jobs run at once (default 2), and `MAX_QUEUED_JOBS` can wait (default 10).
- The client IP is read from `X-Forwarded-For`, counting `TRUSTED_PROXY_HOPS` entries in from the right (default 1, for Traefik alone).
- PDF downloads are limited to `PDF_RENDERS_PER_IP_PER_HOUR` (default 60).
- An httpOnly owner cookie means only the browser that started a job can cancel it or see it as "in progress". Anyone with a job's unguessable id can view the result.

**Spend cap**

- `DAILY_SPEND_CAP_USD` applies per UTC day. Each accepted job reserves its estimated cost until it finishes, so jobs waiting in the queue can't overcommit the budget.
- Actual usage is recorded for every call, including failed ones.
- If a job crosses the cap partway through, the lectures already generated are kept, unverified if needed, and listed in the notes. The remaining lectures are left out.

**Uploads**

- Limits: `MAX_FILES` (10), `MAX_FILE_MB` (50), `MAX_TOTAL_MB` (150), `MAX_PAGES_PER_FILE` (200).
- Only PDFs are accepted, checked by their magic bytes.
- Some decks are split into chunks: those over the model's PDF page limit per request (600 pages for 1M-context models, otherwise 100), and those over about 22 MB. The chunks are generated two at a time and merged into one lecture section. Each chunk is verified against its own pages.

**Typical cost and time** (measured with `claude-sonnet-5-5` and the verify pass):

- A 40-page Proteinuria deck took about 2 minutes and cost $0.42.
- A 103-page CKD deck plus a 22-page, 33 MB hypertension deck (split by size) took about 6 minutes and cost $1.61 together.

**Everything is in memory**

- Results last about 2 hours (`JOB_TTL_MINUTES`).
- A restart or redeploy loses running jobs and results, and resets the rate limits and the spend counter. Users can save the `.json` and reopen or reprint it later.
- Uploaded PDF bytes are discarded as soon as generation ends.

## Deploying (Dokploy)

1. Create an application from this repo with build type **Dockerfile**, on port **3000**.
2. Add a domain with HTTPS (built-in Traefik), and keep `TRUST_PROXY=true`.
3. Set `ANTHROPIC_API_KEY`, plus any defaults you want to change (model, spend cap, limits). The server needs outbound HTTPS to fetch the price list.
4. Use **1 replica**, because all state is in memory. Set a memory limit of at least 2 GB for Chromium and the in-memory PDFs.
5. Make sure the proxy allows request bodies up to `MAX_TOTAL_MB`.

About the Docker image:

- **Base image:** It's built on `mcr.microsoft.com/playwright:v1.65.2-noble`. The tag must exactly match `playwright-core` in `package.json`, and CI checks this. When upgrading Playwright, bump `playwright-core`, `@playwright/test`, and the Dockerfile's `PLAYWRIGHT_VERSION` together.
- **Health check:** The image has a `HEALTHCHECK` on `/api/health`.
- **Shutdown:** It sets `NEXT_MANUAL_SIG_HANDLE=true` so the app's own SIGTERM handler runs. That handler stops accepting jobs, aborts the running ones, and closes Chromium.

To check the image locally:

```bash
docker build -t studysweet .
docker run --rm -p 3000:3000 -e LLM_PROVIDER=mock -e RENDER_SECRET=dev studysweet
```

## Development

```bash
pnpm lint
pnpm typecheck     # next typegen + tsc
pnpm test          # Vitest unit tests (pnpm test:watch to watch)
pnpm test:e2e      # Playwright against a production build with the mock LLM
```

- **E2E tests:** `pnpm test:e2e` builds first, then serves the standalone output on port 3100 (`E2E_PORT`). To reuse an existing build, run `E2E_SKIP_BUILD=1 pnpm test:e2e`.
- **Production build locally:** Run `pnpm build && sh scripts/start-standalone.sh`. This runs what the Docker image runs.
- **CI** (`.github/workflows/ci.yml`) runs all four checks, builds the Docker image, and smoke-tests `/api/health`.
- **`fixtures/`** is git-ignored. Put real lecture PDFs there for manual evaluation runs. Course material is never committed.

## Licenses

Code: MIT (see [LICENSE](LICENSE)).

Fonts in `public/fonts`:

- IBM Plex Sans Condensed (SIL OFL 1.1)
- a symbol subset of DejaVu Sans Condensed (Bitstream Vera / DejaVu license)

Both license texts are included.
