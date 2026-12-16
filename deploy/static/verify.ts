import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const url = process.env.WEB_URL;
if (!url) throw new Error('Set WEB_URL to the deployed site.');
const site = new URL(url.replace(/\/*$/, '/'));
const read = (path: string, init?: RequestInit) => fetch(new URL(path, site), init);
const page = await read('');
assert.equal(page.status, 200, 'application');
assert.match(page.headers.get('Content-Type') ?? '', /^text\/html/);
const html = await page.text();
assert.match(html, /<title>[^<]+<\/title>/);
const revision = process.env.BUILD_REVISION;
if (revision) assert.ok(html.includes('+' + revision.slice(0, 12) + '</code>'), 'deployed build revision');
const settings = await read('config.json');
assert.equal(settings.status, 200, 'settings');
const config = await settings.json();
const built = JSON.parse(await readFile(new URL('./dist/config.json', import.meta.url), 'utf8'));
assert.deepEqual(config, built, 'deployed settings match this build');
assert.equal(config.solvers[0].name, 'GridKit');
assert.equal(config.solvers[0].kind, 'wasm');
for (const solver of config.solvers) {
  if (solver.kind !== 'wasm') continue;
  const loader = await read(solver.module, { method: 'HEAD' });
  assert.equal(loader.status, 200, 'solver loader');
  assert.match(loader.headers.get('Cache-Control') ?? '', /immutable/);
}
assert.equal((await read('assets/nonexistent.js')).status, 404, 'missing asset');
console.log(`Verified the application at ${site}`);
