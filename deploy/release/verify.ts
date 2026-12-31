import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildId, version } from '../../app/version.ts';
import web from '../cloudflare/web.json' with { type: 'json' };
import { contentTypes } from '../content-types.ts';
import type { manifest } from './manifest.ts';

const [file, site] = process.argv.slice(2);
if (!file || !site) throw new Error('Usage: pnpm verify:web <release.json> <extracted site>');
const release: ReturnType<typeof manifest> = JSON.parse(await readFile(file, 'utf8'));
assert.equal(release.version, version);
assert.match(release.revision, /^[0-9a-f]{40}$/);
const expected = buildId(release.revision);
const directory = pathToFileURL(resolve(site) + sep);
const webUrl = new URL('https://' + web.route.pattern);

const read = (path: string) => fetch(new URL(path, webUrl), { redirect: 'error' });
const page = await read('');
assert.equal(page.status, 200, 'application');
assert.match(page.headers.get('Content-Type') ?? '', /^text\/html/);
assert.match(page.headers.get('Cache-Control') ?? '', /\bno-transform\b/, 'serve the original HTML');
const html = await page.text();
assert.ok(html.includes('<title>GridKit Web</title>'), 'page title');
assert.ok(html.includes('<meta property="og:title" content="GridKit Web"'), 'Open Graph title');
assert.ok(html.includes(`<link rel="canonical" href="${webUrl.href}">`), 'canonical URL');
assert.ok(html.includes(`<meta property="og:url" content="${webUrl.href}">`), 'Open Graph URL');
const marker = `<meta name="gridkit-build" content="${expected}"`;
assert.ok((await readFile(new URL('index.html', directory), 'utf8')).includes(marker), 'Wrong extracted web build');
assert.ok(html.includes(marker), 'Expected deployed GridKit Web ' + expected);
const settings = await read('config.json');
assert.equal(settings.status, 200, 'settings');
const built = JSON.parse(await readFile(new URL('config.json', directory), 'utf8'));
assert.deepEqual(await settings.json(), built, 'deployed settings match this build');
// The map and GridKit are among them.
await Promise.all((await readdir(new URL('assets/', directory))).map(async name => {
  const path = 'assets/' + name, response = await read(path), type = contentTypes[extname(name)];
  assert.equal(response.status, 200, path);
  assert.match(response.headers.get('Cache-Control') ?? '', /immutable/, path);
  if (type) assert.match(response.headers.get('Content-Type')?.split(';')[0] ?? '', type, path);
  assert.ok((await readFile(new URL(path, directory))).equals(await response.bytes()), path + ' differs from this build');
}));
assert.equal((await read('licenses/SuiteSparse/LICENSE.txt')).status, 200, 'licenses');
assert.equal((await read('assets/nonexistent.js')).status, 404, 'missing asset');
console.log(`Verified the application at ${webUrl}`);
