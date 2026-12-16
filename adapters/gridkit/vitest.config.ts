import { defineConfig } from 'vitest/config';

// `pnpm smoke` holds the running containers' solver to the contract; everything else runs without them.
export default defineConfig(({ mode }) => ({
  test: { fileParallelism: mode !== 'smoke', include: mode === 'smoke' ? ['test/stack.smoke.ts', 'test/studies.smoke.ts'] : mode === 'wasm' ? ['test/wasm.smoke.ts'] : ['test/**/*.test.ts'], environment: 'node' },
}));
