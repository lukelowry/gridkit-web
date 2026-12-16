import { defineConfig } from 'vitest/config';

// One `pnpm test` across the workspace; each project keeps its own configuration.
export default defineConfig({ test: { projects: ['adapters/*', 'packages/*', 'apps/*/vit{e,est}.config.ts', 'deploy'] } });
