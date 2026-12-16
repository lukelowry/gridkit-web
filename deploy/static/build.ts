import { writeFile } from 'node:fs/promises';
import type { Config } from 'web';
import { packageSolver } from './gridkit.ts';
import headers from '../../apps/web/headers.json' with { type: 'json' };

const dist = new URL('dist/', import.meta.url);
const config: Config = { solvers: [await packageSolver(dist)], library: process.env.LIBRARY_URL?.trim() || null };
await writeFile(new URL('config.json', dist), JSON.stringify(config) + '\n');
await writeFile(new URL('_headers', dist), [
  '/*',
  ...Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`),
  '/engines/*',
  '  Cache-Control: public, max-age=31536000, immutable',
  '',
].join('\n'));
