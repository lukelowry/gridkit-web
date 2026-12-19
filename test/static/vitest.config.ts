import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

const config = new URL('../../apps/web/dist/static/config.json', import.meta.url);
const { solvers } = JSON.parse(readFileSync(config, 'utf8'));

/** `pnpm smoke:wasm`: the built static site and the engine it ships. */
export default defineConfig({ test: {
  globalSetup: ['packages/formats/test/compile.ts'],
  include: ['packages/solver/test/wasm.smoke.ts', 'test/static/*.smoke.ts'],
  env: { GRIDKIT_SMOKE_SOLVER: new URL(solvers[0].address, config).href },
} });
