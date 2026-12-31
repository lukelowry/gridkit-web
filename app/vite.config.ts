import { svelte } from '@sveltejs/vite-plugin-svelte';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { version, buildId } from './version.ts';
import { headersPlugin } from './build/headers.ts';
import { licensesPlugin } from './build/licenses.ts';

const revision = process.env.BUILD_REVISION ?? '';
const build = revision ? buildId(revision) : version;
const latkit = JSON.parse(readFileSync(new URL('node_modules/latkit/package.json', import.meta.url), 'utf8'));

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  // Relative, so one build serves from any path; the UI finds config.json, and its services, beside it.
  base: './',
  plugins: [svelte(), headersPlugin, licensesPlugin],
  define: { 'import.meta.env.BUILD_ID': JSON.stringify(build), 'import.meta.env.LATKIT_VERSION': JSON.stringify(latkit.version) },
  build: {
    // Load workspace styles at startup so opening a panel needs no additional stylesheet.
    cssCodeSplit: false,
    // Keep small worker scripts as files: data URLs are blocked by the browser's connection policy.
    assetsInlineLimit: 0,
    // The oldest browsers main.ts mounts the UI in.
    target: ['chrome116', 'edge116', 'firefox125', 'safari17.4'],
    // Modules run in source order whichever files hold them, so zod.ts is read before any schema is made.
    rolldownOptions: { output: { strictExecutionOrder: true } },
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
});
