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

- Stateless Next.js app: lecture PDFs → study guide JSON (LLM) → viewer / quiz / PDF (Chromium). See README.md.
- `src/lib/guide-schema.ts` is the contract between LLM and renderer. LLM-facing draft schemas use `.nullable()`, never `.optional()`, and no unions.
- `src/components/guide/*` must stay hook-free: it renders in both the client viewer and the `/print/[id]` server route.
- Theme tokens live in `src/lib/themes.ts` AND `src/app/guide.css`; a unit test keeps them in sync.
- Zod 4: use `.prefault({})` (not `.default({})`) for nested objects that need inner defaults.
- Checks: `pnpm lint && pnpm typecheck && pnpm test && pnpm test:e2e` (e2e uses `LLM_PROVIDER=mock`).
- Never commit `fixtures/` (copyrighted lecture PDFs) or the planning doc.
