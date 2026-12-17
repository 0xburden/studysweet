import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  // Native / heavy Node packages: load with plain require instead of bundling.
  serverExternalPackages: ['playwright-core', 'unpdf', '@napi-rs/canvas', 'pdf-lib'],
  // Files read at runtime that the tracer can't see: prompt templates, and
  // playwright-core's data files (browsers.json etc.).
  outputFileTracingIncludes: {
    '/api/jobs': ['./src/server/prompts/*.md'],
    '/api/practice': ['./src/server/prompts/*.md'],
    '/api/jobs/[id]/pdf': ['./node_modules/playwright-core/**/*'],
    '/api/render': ['./node_modules/playwright-core/**/*'],
  },
  poweredByHeader: false,
  outputFileTracingRoot: process.cwd(),
  turbopack: {
    root: process.cwd(),
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
};

export default nextConfig;
