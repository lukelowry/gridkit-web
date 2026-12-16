import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { deploymentUrl } from '../url.ts';
import { engineFiles } from './gridkit.ts';

const site = deploymentUrl('WEB_URL');
const read = (path: string) => fetch(new URL(path, site));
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
  const module = new URL(solver.module, site);
  const local = new URL(solver.module, new URL('./dist/', import.meta.url));
  await Promise.all(Object.entries(engineFiles).map(async ([file, type]) => {
    const response = await fetch(new URL(file, module));
    assert.equal(response.status, 200, file);
    assert.match(response.headers.get('Cache-Control') ?? '', /immutable/, file);
    assert.match(response.headers.get('Content-Type')?.split(';')[0] ?? '', type, file);
    const bytes = await readFile(new URL(file, local));
    assert.ok(bytes.equals(await response.bytes()), file + ' differs from this build');
  }));
}
assert.equal((await read('assets/nonexistent.js')).status, 404, 'missing asset');
console.log(`Verified the application at ${site}`);
