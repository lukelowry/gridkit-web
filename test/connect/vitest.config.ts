import { defineConfig } from 'vitest/config';

if (!process.env.GRIDKIT_SMOKE_SOLVER) throw new Error('Set GRIDKIT_SMOKE_SOLVER to the local gconnect solver URL.');

/** `pnpm smoke:connect`: the solver contract through an approved Connect session. */
export default defineConfig({ test: {
  globalSetup: ['packages/formats/test/compile.ts'],
  include: ['packages/solver/test/stack.smoke.ts'],
  setupFiles: ['test/connect/setup.ts'],
} });
