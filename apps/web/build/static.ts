import { writeFile } from 'node:fs/promises';
import type { Config } from '../src/config.ts';
import { geography } from './assets.ts';
import { packageSolver } from './gridkit.ts';
import { headers } from './headers.ts';

const dist = new URL('../dist/static/', import.meta.url);
await geography(dist);
const config: Config = { solvers: [await packageSolver(dist)], library: 'https://library.gridkit.us/' };
await writeFile(new URL('config.json', dist), JSON.stringify(config) + '\n');
await writeFile(new URL('_headers', dist), [
  '/*',
  ...Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`),
  // Keep Cloudflare from injecting scripts blocked by the document's content security policy.
  '/',
  '  Cache-Control: public, max-age=0, must-revalidate, no-transform',
  '/engines/*',
  '  Cache-Control: public, max-age=31536000, immutable',
  // Vite names each built asset by its content, the map among them.
  '/assets/*',
  '  Cache-Control: public, max-age=31536000, immutable',
  '',
].join('\n'));
