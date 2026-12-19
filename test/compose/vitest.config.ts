import { execFileSync } from 'node:child_process';
import { defineConfig } from 'vitest/config';

const compose = (...args: string[]) => execFileSync('docker', ['compose', ...args], { encoding: 'utf8' }).trim();
const site = process.env.GRIDKIT_SMOKE_ORIGIN ?? `http://${compose('port', 'web', '8080')}`;

/** `pnpm smoke`: the running stack, through its UI container. */
export default defineConfig({ test: {
  globalSetup: ['packages/formats/test/compile.ts'],
  // A running service owns one simulation at a time.
  fileParallelism: false,
  include: ['packages/solver/test/{stack,studies}.smoke.ts', 'test/compose/*.smoke.ts'],
  env: { GRIDKIT_SMOKE_ORIGIN: site, GRIDKIT_SMOKE_SOLVER: new URL('/api/solvers/gridkit/', site).href },
} });
