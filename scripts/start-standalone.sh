#!/usr/bin/env sh
# Run the production standalone build locally (what the Docker image runs).
# Usage: pnpm build && sh scripts/start-standalone.sh
set -e
cd "$(dirname "$0")/.."
rm -rf .next/standalone/public .next/standalone/.next/static
cp -r public .next/standalone/public
cp -r .next/static .next/standalone/.next/static
cd .next/standalone
exec node server.js
