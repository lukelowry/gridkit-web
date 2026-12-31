import { defineConfig } from 'vitest/config';

/** `pnpm smoke`: the running container. */
export default defineConfig({ test: { root: import.meta.dirname } });
