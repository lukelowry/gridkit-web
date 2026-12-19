import { writeFile } from 'node:fs/promises';
import type { Config } from 'web';
import { libraryUrl } from '../url.ts';
import { geography } from './geography.ts';
import { packageSolver } from './gridkit.ts';
import headers from '../../apps/web/headers.json' with { type: 'json' };

const dist = new URL('dist/', import.meta.url);
const map = await geography();
const config: Config = { solvers: [await packageSolver(dist)], library: libraryUrl.href };
await writeFile(new URL('config.json', dist), JSON.stringify(config) + '\n');
await writeFile(new URL('_headers', dist), [
  '/*',
  ...Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`),
  // Keep Cloudflare from injecting scripts blocked by the document's content security policy.
  '/',
  '  Cache-Control: public, max-age=0, must-revalidate, no-transform',
  '/' + map.path,
  '  Cache-Control: public, max-age=31536000, immutable',
  '/engines/*',
  '  Cache-Control: public, max-age=31536000, immutable',
  '',
].join('\n'));
