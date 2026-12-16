import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ mode }) => {
  if (mode === 'smoke') {
    // The running stack took its solvers from here.
    if (existsSync('.env')) process.loadEnvFile();
    // A running service owns one simulation at a time.
    return { test: {
      include: [`packages/solver/test/*.smoke.ts`, 'apps/web/test/*.smoke.ts'], exclude: ['**/wasm.smoke.ts'], fileParallelism: false,
    } };
  }
  if (mode === 'wasm') return { test: { include: [`packages/solver/test/wasm.smoke.ts`] } };
  return { test: { projects: ['packages/*', 'apps/*/vit{e,est}.config.ts', 'deploy'] } };
});
