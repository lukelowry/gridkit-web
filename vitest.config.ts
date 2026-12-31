import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

// Runes compile in tests as they do in the build: for the browser, where effects run.
export default defineConfig({
  plugins: [svelte({ configFile: false })],
  resolve: { conditions: ['browser'] },
  test: {
    include: ['{app,packages/*,deploy/release}/{src,test}/**/*.test.ts'],
    environment: './vitest.environment.ts',
  },
});
