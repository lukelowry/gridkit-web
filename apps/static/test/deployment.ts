import assert from 'node:assert/strict';

const site = new URL('/', process.argv[2]);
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
const engine = await read(config.solver.module, { method: 'HEAD' });
assert.equal(engine.status, 200, 'GridKit engine');
assert.match(engine.headers.get('Cache-Control') ?? '', /immutable/);

const listing = await read(config.library);
assert.equal(listing.status, 200, 'library service binding');
assert.ok(Array.isArray(await listing.json()), 'expected a library listing');
const file = 'api/library/IEEE39/IEEE39.case.json';
const head = await read(file, { method: 'HEAD' });
assert.equal(head.status, 200, file);
assert.match(head.headers.get('Content-Type') ?? '', /^application\/json/);
const tag = head.headers.get('ETag');
assert.ok(tag, 'missing R2 validator');
assert.equal((await read(file, { headers: { 'If-None-Match': tag } })).status, 304, 'conditional read');
assert.equal((await read('assets/nonexistent.js')).status, 404, 'missing asset');
assert.equal((await read('api/nonexistent')).status, 404, 'unknown API route');

console.log(`Verified the application, engine and library at ${site}`);
