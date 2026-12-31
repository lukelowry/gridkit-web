import assert from 'node:assert/strict';
import { hash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { headers } from './headers.ts';

const dist = new URL('../dist/static/', import.meta.url), assets = new URL('assets/', dist);
const maps = (await readdir(assets)).filter(name => name.endsWith('.pmtiles'));
assert.equal(maps.length, 1, 'Expected one bundled map');
assert.equal(hash('sha256', await readFile(new URL(maps[0]!, assets))), '5d51114ff55edae847f108390fdd50f5ae13ea7b2e93d426f3d6f0f3b7b4d8b7', maps[0]);
await writeFile(new URL('_headers', dist), [
  '/*',
  ...Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`),
  // Keep Cloudflare from injecting scripts blocked by the document's content security policy.
  '/',
  '  Cache-Control: public, max-age=0, must-revalidate, no-transform',
  // Vite names each built asset by its content, the map and GridKit among them.
  '/assets/*',
  '  Cache-Control: public, max-age=31536000, immutable',
  '',
].join('\n'));
