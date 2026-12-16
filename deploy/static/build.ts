import { writeFile } from 'node:fs/promises';
import type { Config } from 'web';
import { build } from '../../build.config.ts';
import headers from '../../apps/web/headers.json' with { type: 'json' };

const dist = new URL('dist/', import.meta.url);
const service = process.env.SOLVER_PATH?.trim();
if (service && (/^[a-z][a-z0-9+.-]*:/i.test(service) || /^[\\/]{2}/.test(service)))
  throw new Error('SOLVER_PATH must be a path on this site.');
const solver: Config['solver'] = service ? { kind: 'service', base: service }
  : await (await import(`./${build.adapter}.ts`)).packageSolver(dist);
const config: Config = { solver, library: process.env.LIBRARY_URL?.trim() || null };
await writeFile(new URL('config.json', dist), JSON.stringify(config) + '\n');
await writeFile(new URL('_headers', dist), [
  '/*',
  ...Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`),
  '/engines/*',
  '  Cache-Control: public, max-age=31536000, immutable',
  '',
].join('\n'));
