import { svelte } from '@sveltejs/vite-plugin-svelte';
import { join } from 'node:path';
import { solverRoot } from '../selection.ts';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import metadata from './package.json' with { type: 'json' };
import { documentPolicyPlugin } from './src/document-policy.ts';

const { version } = metadata;
const revision = process.env.BUILD_REVISION ?? '';
const buildId = /^[a-f0-9]{7,40}$/i.test(revision) ? `${version}+${revision.slice(0, 12)}` : version;

export default defineConfig(({ mode }) => ({
  root: fileURLToPath(new URL('.', import.meta.url)),
  // Relative, so one build serves from any path; the UI finds config.json, and its services, beside it.
  base: './',
  resolve: { alias: { 'virtual:solver': join(solverRoot, 'index.ts') } },
  plugins: [svelte(), documentPolicyPlugin, {
    name: 'site-url',
    transformIndexHtml() {
      if (!process.env.WEB_URL) return [];
      const url = new URL(process.env.WEB_URL).href;
      return [
        { tag: 'link', attrs: { rel: 'canonical', href: url } },
        { tag: 'meta', attrs: { property: 'og:url', content: url } },
      ];
    },
  }],
  define: { 'import.meta.env.BUILD_ID': JSON.stringify(buildId) },
  build: {
    // Load workspace styles at startup so opening a panel needs no additional stylesheet.
    cssCodeSplit: false,
    // Keep small worker scripts as files: data URLs are blocked by the browser's connection policy.
    assetsInlineLimit: 0,
    target: ['chrome107', 'edge107', 'firefox104', 'safari16'],
    modulePreload: {
      // import() fetches its own entry. A second request via modulepreload makes WebKit reuse a failed load on retry.
      resolveDependencies: (entry, dependencies, { hostType }) =>
        hostType === 'js' ? dependencies.filter(dependency => dependency !== entry) : dependencies,
    },
  },
  // Latkit locates its WASM and worker beside its modules. Dependency prebundling moves those URLs in development.
  optimizeDeps: { exclude: ['latkit'] },
  // The solver in the page starts the engine's worker from its own, which imports the engine module at run time.
  worker: { format: 'es' as const },
  // `pnpm smoke` drives the running containers; everything else runs without them.
  test: { include: mode === 'smoke' ? ['test/*.smoke.ts'] : ['src/**/*.test.ts'], environment: 'node' },
}));
