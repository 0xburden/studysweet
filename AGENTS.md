<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Project notes (StudySweet)

Stateless Next.js app: lecture PDFs → study guide JSON (LLM) → viewer / quiz / PDF (Chromium). README.md has the architecture, code map, API, and env vars; keep it current when behavior, limits, env vars, or routes change.

### Contracts and invariants

- `src/lib/guide-schema.ts` is the contract between LLM and renderer. LLM-facing draft schemas use `.nullable()`, never `.optional()`, and no unions.
- The model returns `correct` + `distractors`; the server shuffles and assigns letters (balanced key). Never ask the model for letters.
- MCQ stems and options carry no bold/italics (it leaks answers); rationales may. Enforced in post-processing and again at display time.
- Objective and question ids are derived from content (`src/lib/ids.ts`). Changing `normText` or the id inputs orphans every learner's saved progress, so treat that as a migration.
- Learner progress is browser-only (`localStorage`, `src/lib/learning/store.ts`). Never persist it, PDFs, or guide content server-side. `/api/practice` stores nothing.
- API errors always use `apiError()` (`src/server/http/errors.ts`): `{ error: { code, message } }`, and the message is shown to users verbatim, so write it for them.

### Code conventions

- `src/components/guide/*` must stay hook-free: it renders in both the client viewer and the `/print/[id]` server route.
- Theme tokens live in `src/lib/themes.ts` AND `src/app/guide.css`; a unit test keeps them in sync.
- Zod 4: use `.prefault({})` (not `.default({})`) for nested objects that need inner defaults.
- Server singletons (adapter, pricing, Chromium, queues) hang off `globalThis.__studysweet*` so they survive dev HMR; follow that pattern for new ones.
- Prompts are markdown in `src/server/prompts/` with `{{var}}` placeholders, read at runtime (a missing var throws). The Dockerfile copies that directory explicitly.
- New env vars go in `src/server/env.ts` (zod-validated at boot) AND `.env.example`, and in the README if user-facing.
- Mock fixtures in `tests/mock-guides/` must validate against `MockGuideFixtureSchema` (unit-tested); update them when the guide schema changes.
- Playwright versions move in lockstep: `playwright-core`, `@playwright/test`, and `PLAYWRIGHT_VERSION` in the Dockerfile (CI checks the image tag).

### Checks

- `pnpm lint && pnpm typecheck && pnpm test && pnpm test:e2e`. E2E builds and runs the standalone server with `LLM_PROVIDER=mock`; `E2E_SKIP_BUILD=1` reuses an existing build.
- Run the app locally with `LLM_PROVIDER=mock` (the `.env.example` default); never spend real API credit without being asked.

### Never commit

- `fixtures/` (copyrighted lecture PDFs), `STUDY_GUIDE_APP_PLAN.md` (planning doc), or `.env*` other than `.env.example`.
