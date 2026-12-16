import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ mode }) => {
  if (mode === 'smoke') {
    if (existsSync('.env')) process.loadEnvFile();
    const origin = process.env.GRIDKIT_SMOKE_ORIGIN;
    const compose = (...args: string[]) => execFileSync('docker', ['compose', ...args], { encoding: 'utf8' }).trim();
    // A running service owns one simulation at a time.
    return { test: {
      fileParallelism: false,
      include: ['packages/solver/test/*.smoke.ts', 'apps/web/test/*.smoke.ts'],
      exclude: ['**/wasm.smoke.ts'],
      env: {
        GRIDKIT_SMOKE_ORIGIN: origin ?? `http://${compose('port', 'web', '8080')}`,
        GRIDKIT_SMOKE_SERVICES: origin
          ? (process.env.COMPOSE_PROFILES ?? '').replaceAll(',', ' ')
          : compose('--profile', '*', 'ps', '--status', 'running', '--services'),
      },
    } };
  }
  if (mode === 'wasm') return { test: { include: [`packages/solver/test/wasm.smoke.ts`] } };
  return { test: { projects: ['packages/*', 'apps/*/vit{e,est}.config.ts', 'deploy'] } };
});
