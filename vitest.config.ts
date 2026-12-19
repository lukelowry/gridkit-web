import { defineConfig } from 'vitest/config';

export default defineConfig({ test: {
  globalSetup: ['packages/formats/test/compile.ts'],
  projects: [
    'packages/*', 'apps/*/vit{e,est}.config.ts',
    { test: { name: 'release', include: ['deploy/release/test/*.test.ts'] } },
  ],
} });
