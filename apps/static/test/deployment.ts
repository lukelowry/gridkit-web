import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { verifyLibrary } from '../../../services/library/test/reads.ts';

const site = new URL(process.argv[2]!);
const read = (path: string, init?: RequestInit) => fetch(new URL(path, site), init);

const page = await read('');
assert.equal(page.status, 200, 'application');
assert.match(page.headers.get('Content-Type') ?? '', /^text\/html/);
const html = await page.text();
assert.match(html, /<title>GridKit<\/title>/);
const revision = process.argv[3];
if (revision) assert.ok(html.includes('+' + revision.slice(0, 12) + '</code>'), 'deployed build revision');

const settings = await read('config.json');
assert.equal(settings.status, 200, 'settings');
const config = await settings.json();
assert.equal(config.library, 'api/library/');
assert.equal(config.solver.kind, 'gridkit-wasm');
assert.match(config.solver.module, /^engines\/gridkit\/[0-9a-f]{64}\/DynamicSimulation\.mjs$/);
if (revision) {
  const built = JSON.parse(await readFile(new URL('../dist/web/config.json', import.meta.url), 'utf8'));
  assert.deepEqual(config.solver, built.solver, 'deployed GridKit engine matches this build');
}
const moduleUrl = new URL(config.solver.module, site);
const engine = await fetch(moduleUrl, { method: 'HEAD' });
assert.equal(engine.status, 200, 'GridKit engine loader');
assert.match(engine.headers.get('Cache-Control') ?? '', /immutable/);
const wasm = await fetch(new URL('DynamicSimulation.wasm', moduleUrl));
assert.equal(wasm.status, 200, 'GridKit WASM');
assert.match(wasm.headers.get('Content-Type') ?? '', /^application\/wasm\b/);
assert.ok(WebAssembly.validate(await wasm.arrayBuffer()), 'invalid GridKit WASM');

await verifyLibrary(new URL(config.library, site));
assert.equal((await read('assets/nonexistent.js')).status, 404, 'missing asset');
assert.equal((await read('api/nonexistent')).status, 404, 'unknown API route');

console.log(`Verified the application, engine and library at ${site}`);
