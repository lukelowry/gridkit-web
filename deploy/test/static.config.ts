import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

const config = new URL('../../app/dist/static/config.json', import.meta.url);

/** `pnpm smoke:wasm`: the built static site and the engine it ships. */
export default defineConfig({ test: {
  root: resolve(import.meta.dirname, '../..'),
  include: ['packages/gridkit/test/*.smoke.ts', 'deploy/test/site.smoke.ts'],
  env: { GRIDKIT_SMOKE_SOLVER: new URL(JSON.parse(readFileSync(config, 'utf8')).solver, config).href },
} });
