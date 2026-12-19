import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { buildCompiler } from './packages/solver/test/compile.ts';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ mode }) => {
  buildCompiler();
  if (mode === 'connect') {
    if (!process.env.GRIDKIT_SMOKE_SOLVER) throw new Error('Set GRIDKIT_SMOKE_SOLVER to the local gconnect solver URL.');
    return { test: { include: ['packages/solver/test/stack.smoke.ts'], setupFiles: ['test/connect/setup.ts'] } };
  }
  if (mode === 'smoke') {
    const origin = process.env.GRIDKIT_SMOKE_ORIGIN;
    const compose = (...args: string[]) => execFileSync('docker', ['compose', ...args], { encoding: 'utf8' }).trim();
    const site = origin ?? `http://${compose('port', 'web', '8080')}`;
    // A running service owns one simulation at a time.
    return { test: {
      fileParallelism: false,
      include: ['packages/solver/test/*.smoke.ts', 'test/compose/*.smoke.ts'],
      exclude: ['**/wasm.smoke.ts'],
      env: {
        GRIDKIT_SMOKE_ORIGIN: site,
        GRIDKIT_SMOKE_SOLVER: new URL('/api/solvers/gridkit/', site).href,
      },
    } };
  }
  if (mode === 'wasm') {
    const config = new URL('./apps/web/dist/static/config.json', import.meta.url);
    const { solvers } = JSON.parse(readFileSync(config, 'utf8'));
    return { test: {
      include: ['packages/solver/test/wasm.smoke.ts', 'test/static/*.smoke.ts'],
      env: { GRIDKIT_SMOKE_SOLVER: new URL(solvers[0].address, config).href },
    } };
  }
  return { test: { projects: [
    'packages/*', 'apps/*/vit{e,est}.config.ts',
    { test: { name: 'release', include: ['deploy/release/test/*.test.ts'] } },
  ] } };
});
