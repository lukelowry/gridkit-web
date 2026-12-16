import { writeFile } from 'node:fs/promises';
import type { Config } from 'web';
import { deploymentUrl } from '../url.ts';
import { packageSolver } from './gridkit.ts';
import headers from '../../apps/web/headers.json' with { type: 'json' };

const dist = new URL('dist/', import.meta.url);
const library = process.env.LIBRARY_URL?.trim() ? deploymentUrl('LIBRARY_URL').href : null;
const config: Config = { solvers: [await packageSolver(dist)], library };
await writeFile(new URL('config.json', dist), JSON.stringify(config) + '\n');
await writeFile(new URL('_headers', dist), [
  '/*',
  ...Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`),
  '/engines/*',
  '  Cache-Control: public, max-age=31536000, immutable',
  '',
].join('\n'));
