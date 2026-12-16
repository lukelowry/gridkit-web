import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

// Runes compile in the workspace's own tests as they do in the UI's build.
export default defineConfig({ plugins: [svelte()], test: { include: ['src/**/*.test.ts', 'test/**/*.test.ts'], environment: 'node' } });
