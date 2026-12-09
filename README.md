# StudySweet

Turn 1 to many lecture PDFs into a compact, themed, exam-ready study guide:

- learning objectives answered precisely (with the numbers, doses, and cutoffs)
- key tables, worked cases, clinical pearls with exam traps, and a "Know for the exam" box
- practice MCQs per lecture with a balanced answer key
- a night-before rapid-review page
- a **Notes & flags** panel listing every correction, discrepancy, addition beyond the slides, and unreadable slide

You can view the guide in the browser, download it as a PDF (pink, light, or dark theme), quiz yourself on the MCQs, or save it as `.json` and reopen it later.

Stack: Next.js (App Router) + React + TypeScript, Tailwind CSS v4, TanStack Query, the Vercel AI SDK (Anthropic by default; OpenAI and OpenAI-compatible adapters included), and Playwright/Chromium for PDF rendering. No database and no auth. The server is **stateless**: jobs live in memory and expire.

## Quick start (no API key needed)

```bash
pnpm install
pnpm exec playwright install chromium   # headless Chromium for PDF rendering
cp .env.example .env.local              # LLM_PROVIDER=mock by default
pnpm dev
```

Open http://localhost:3000, add any PDFs, and click **Generate**. With `LLM_PROVIDER=mock`, the app serves a fixture guide from `tests/mock-guides/` (`MOCK_GUIDE=renal` or `fiv`) instead of calling a model. This costs nothing and needs no network.

## Using a real model

The only required setting is the API key:

```bash
LLM_PROVIDER=anthropic               # the default
ANTHROPIC_API_KEY=sk-ant-...
```

Everything else has a default:

| Setting | Default | Notes |
|---|---|---|
| `LLM_MODEL` | `claude-sonnet-5-5` | Any model id the provider accepts. |
| `LLM_VERIFY_MODEL` | same as `LLM_MODEL` | Optional cheaper model for the verify pass, e.g. `claude-haiku-5-5`. |
| `DAILY_SPEND_CAP_USD` | `10` | |
| Model prices | looked up automatically | See **Pricing** below. |

**Pricing.** Model prices for the spend cap are looked up automatically from the public [Vercel AI Gateway price list](https://ai-gateway.vercel.sh/v1/models), at startup and then daily.

- Tiered prices are applied by request size, and the verify model is priced on its own.
- These are the Gateway's published prices, which normally match the provider's list prices but aren't guaranteed to.
- To override the lookup for `LLM_MODEL`, set `PRICE_INPUT_PER_MTOK` and `PRICE_OUTPUT_PER_MTOK` (optionally `PRICE_CACHED_INPUT_PER_MTOK`).
- If the model id isn't in the list, the server refuses to start with a clear message.
- If the list can't be reached, the server still starts but refuses new jobs until prices load. It retries every minute.
- Mock and self-hosted models are treated as free unless you set prices.

The other providers are:

- **OpenAI:** set `LLM_PROVIDER=openai` and `OPENAI_API_KEY`. PDFs are sent natively. Set `PDF_INPUT_MODE=text+images` if your model can't read PDFs.
- **OpenAI-compatible (self-hosted):** set `LLM_PROVIDER=openai-compatible` and `OPENAI_COMPATIBLE_BASE_URL` (plus `OPENAI_COMPATIBLE_API_KEY` if your server needs one). Text is extracted page by page. Pages with a missing or garbled text layer are rasterized to PNG and sent as images. With `PDF_INPUT_MODE=text`, those pages are marked unreadable instead.

**Prompt caching** (`ANTHROPIC_PROMPT_CACHE=off|5m|1h`, default `off`) marks the PDF so the verify pass can reuse it from the cache. It is off by default for two reasons: a long generate call can outlast the 5-minute cache, and the verify call uses a different output schema, which may invalidate the cached prefix. When it is on, the server logs cache reads and writes for each call, so you can measure whether it actually saves money for your model.

All environment variables are validated at startup with readable errors. See [`.env.example`](.env.example) for the full list and defaults.

## How it works

```
POST /api/jobs (PDFs + options)
  → inspect PDFs (magic bytes, encryption, page count, text-layer health)
  → rate limit / concurrency / spend-cap pre-flight
  → in-memory queue (MAX_CONCURRENT_JOBS)
      per lecture (2 in parallel):
        GENERATE  (decks over 100 pages are split into ≤50-page chunks + a MERGE call)
        VERIFY    (re-checks numbers, recomputes math, JSON-pointer patches)
      COMBINE     (≥2 lectures: title, subtitle, cover table; text only)
      post-process (no LLM): strip HTML, remove em dashes, fix table rows,
                    drop ambiguous MCQs, assign letters with balanced answers (±1 of n/4)
  → guide JSON kept in memory for JOB_TTL_MINUTES
GET /api/jobs/:id/pdf → headless Chromium prints /print/:id (HMAC-token gated)
```

The model returns `correct` + `distractors`, and **the server** shuffles the options and assigns letters. The viewer and the PDF render the same React components (`src/components/guide/`) from the same CSS (`src/app/guide.css`), so the preview matches the download. Changing the theme, density, MCQ columns, or answer keys after generation only re-renders the PDF, so it costs no tokens.

| Path | What |
|---|---|
| `src/lib/` | config + guide schemas (zod), themes, rich-text markup, seeded shuffle, quiz logic |
| `src/server/llm/` | provider adapters (AI SDK `streamText` + `Output.object`), mock adapter |
| `src/server/pipeline/` | generate, chunk/merge, verify + patch, combine, post-processing |
| `src/server/prompts/` | prompt templates (markdown) |
| `src/server/pdf/` | inspect, split, text extraction, rasterize |
| `src/server/jobs/`, `guard/` | in-memory job store + queue, rate limit, spend cap |
| `src/server/render/` | Chromium singleton, print tokens, PDF rendering |
| `src/app/print/[id]` | print-only route (page band, footer and page numbers via CSS `@page` margin boxes) |

### API

| Method | Path | Notes |
|---|---|---|
| POST | `/api/jobs` | multipart `files` + `config` (JSON). Returns 202 `{ jobId, estimateUsd }` |
| GET | `/api/jobs/:id` | status, per-lecture progress, usage, guides when done |
| DELETE | `/api/jobs/:id` | cancel (aborts in-flight LLM calls) |
| GET | `/api/jobs/:id/pdf` | `?theme=&density=&includeAnswerKey=&mcqColumns=&guide=` |
| POST | `/api/render` | `{ bundle \| guide, guideIndex, render }` re-renders a saved guide (no LLM) |
| GET | `/api/limits` | remaining quota for the caller |
| GET | `/api/health` | `{ ok, chromium, jobs, pricing }` |

Errors always have the shape `{ error: { code, message } }`, and the message is shown to the user as is.

## Limits and statelessness

- Per IP: `JOBS_PER_IP_PER_HOUR` (default 4), with 1 job at a time. Overall: `MAX_CONCURRENT_JOBS` jobs running (default 2) and `MAX_QUEUED_JOBS` waiting (default 10).
  - The client IP is read from the right of `X-Forwarded-For`, `TRUSTED_PROXY_HOPS` entries in (default 1, for Traefik alone).
  - PDF downloads are limited to `PDF_RENDERS_PER_IP_PER_HOUR`.
- An httpOnly owner cookie means only the browser that started a job can cancel it, or see it as "in progress". A job's unguessable id is enough to view the result.
- Daily spend cap (`DAILY_SPEND_CAP_USD`, UTC day). Each accepted job reserves its pre-flight estimate until it finishes, so jobs waiting in the queue can't overcommit the budget.
  - Actual usage is recorded for every call, including failed ones.
  - If the cap is crossed mid-run, lectures already generated are kept, unverified if needed, and listed in the notes. The remaining lectures are left out.
- Uploads: `MAX_FILES` (10), `MAX_FILE_MB` (50), `MAX_TOTAL_MB` (150), `MAX_PAGES_PER_FILE` (200). Only PDFs are accepted, checked by magic bytes.
  - Decks over 100 pages (Anthropic's per-request PDF limit) or about 22 MB are split into chunks of up to 50 pages. The chunks are generated two at a time, merged into one lecture section, and each chunk is verified against its own pages.
  - A 200-page deck is 4 chunks: roughly 1.3M input tokens with verify, about $3 on Sonnet 5.5, and several more minutes than a normal deck.
- **Everything is in memory.** Results last about 2 hours (`JOB_TTL_MINUTES`). A restart or redeploy loses running jobs and results, and resets the rate limits and the spend counter. Users can save the `.json` and reopen or reprint it later.
- Uploaded PDF bytes are discarded as soon as generation ends.

## Deploying (Dokploy)

1. Create an application from this repo with build type **Dockerfile**, on port **3000**.
2. Add a domain with HTTPS (built-in Traefik). Keep `TRUST_PROXY=true`.
3. Set `ANTHROPIC_API_KEY`, plus any defaults you want to change (model, spend cap, limits). The server needs outbound HTTPS to fetch the price list.
4. Use **1 replica** (state is in memory), with a memory limit of at least 2 GB (Chromium plus the in-memory PDFs).
5. Check that the proxy allows request bodies up to `MAX_TOTAL_MB`.

The image is based on `mcr.microsoft.com/playwright:v1.65.2-noble`. Its tag must exactly match `playwright-core` in `package.json`; CI checks this. The image has a `HEALTHCHECK` on `/api/health`. It sets `NEXT_MANUAL_SIG_HANDLE=true` so the app's own SIGTERM handler runs: it stops accepting jobs, aborts the running ones, and closes Chromium.

To check the image locally:

```bash
docker build -t studysweet .
docker run --rm -p 3000:3000 -e LLM_PROVIDER=mock -e RENDER_SECRET=dev studysweet
```

## Development

```bash
pnpm lint
pnpm typecheck
pnpm test          # Vitest unit tests
pnpm test:e2e      # Playwright: production build + mock LLM (builds first)
```

`fixtures/` is git-ignored. Put real lecture PDFs there for manual evaluation runs; course material is never committed.

## Licenses

Code: MIT (see [LICENSE](LICENSE)). Fonts in `public/fonts`: IBM Plex Sans Condensed (SIL OFL 1.1) and a symbol subset of DejaVu Sans Condensed (Bitstream Vera / DejaVu license). Both license texts are included.
