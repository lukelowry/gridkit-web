import { execFileSync } from 'node:child_process';
import { defineConfig } from 'vitest/config';

const compose = (...args: string[]) => execFileSync('docker', ['compose', ...args], { encoding: 'utf8' }).trim();
const site = process.env.GRIDKIT_SMOKE_ORIGIN ?? `http://${compose('port', 'web', '8080')}`;

/** `pnpm smoke`: the running container. */
export default defineConfig({ test: {
  root: import.meta.dirname, include: ['web.smoke.ts'], env: { GRIDKIT_SMOKE_ORIGIN: site },
} });
