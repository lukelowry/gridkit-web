import { defineConfig } from 'vitest/config';

export default defineConfig(({ mode }) => {
  // A running service owns one simulation at a time.
  if (mode === 'smoke') return { test: {
    include: [`packages/solver/test/*.smoke.ts`, 'apps/web/test/*.smoke.ts'], exclude: ['**/wasm.smoke.ts'], fileParallelism: false,
  } };
  if (mode === 'wasm') return { test: { include: [`packages/solver/test/wasm.smoke.ts`] } };
  return { test: { projects: ['packages/*', 'apps/*/vit{e,est}.config.ts', 'deploy'] } };
});
