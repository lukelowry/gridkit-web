import { execFileSync } from 'node:child_process';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ mode }) => {
  if (mode === 'connect') {
    if (!process.env.GRIDKIT_SMOKE_SOLVER) throw new Error('Set GRIDKIT_SMOKE_SOLVER to the local gconnect solver URL.');
    return { test: { include: ['packages/solver/test/stack.smoke.ts'], setupFiles: ['apps/web/test/connect.setup.ts'] } };
  }
  if (mode === 'smoke') {
    const origin = process.env.GRIDKIT_SMOKE_ORIGIN;
    const compose = (...args: string[]) => execFileSync('docker', ['compose', ...args], { encoding: 'utf8' }).trim();
    const site = origin ?? `http://${compose('port', 'web', '8080')}`;
    // A running service owns one simulation at a time.
    return { test: {
      fileParallelism: false,
      include: ['packages/solver/test/*.smoke.ts', 'apps/web/test/*.smoke.ts'],
      exclude: ['**/wasm.smoke.ts'],
      env: {
        GRIDKIT_SMOKE_ORIGIN: site,
        GRIDKIT_SMOKE_SOLVER: new URL('/api/solvers/gridkit/', site).href,
      },
    } };
  }
  if (mode === 'wasm') return { test: { include: ['packages/solver/test/wasm.smoke.ts', 'deploy/test/static.smoke.ts'] } };
  return { test: { projects: ['packages/*', 'apps/*/vit{e,est}.config.ts', 'deploy'] } };
});
