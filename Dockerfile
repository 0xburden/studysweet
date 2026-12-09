# syntax=docker/dockerfile:1.7
# StudySweet: Next.js standalone server + headless Chromium for PDF rendering.
# PLAYWRIGHT_VERSION must exactly match the playwright-core version in package.json.
# Build with the same Node major the Playwright runner image ships (v1.65.2-noble → Node 26).
ARG NODE_VERSION=26
ARG PLAYWRIGHT_VERSION=1.65.2

# ---- deps: install node_modules ----
FROM node:${NODE_VERSION}-bookworm-slim AS deps
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# Node 25+ no longer bundles corepack: install the pnpm pinned in package.json.
RUN npm install -g "pnpm@$(node -p "require('./package.json').packageManager.split('@')[1]")"
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

# ---- build: next build (standalone output) ----
FROM node:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN ./node_modules/.bin/next build

# ---- runner: Playwright image (Chromium + system deps preinstalled) ----
FROM mcr.microsoft.com/playwright:v${PLAYWRIGHT_VERSION}-noble AS runner
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    NEXT_TELEMETRY_DISABLED=1 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    NEXT_MANUAL_SIG_HANDLE=true
COPY --from=build --chown=pwuser:pwuser /app/.next/standalone ./
COPY --from=build --chown=pwuser:pwuser /app/.next/static ./.next/static
COPY --from=build --chown=pwuser:pwuser /app/public ./public
# Prompt templates are read at runtime (also traced, copied explicitly to be safe).
COPY --from=build --chown=pwuser:pwuser /app/src/server/prompts ./src/server/prompts
USER pwuser
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
