import assert from 'node:assert/strict';
import { verifyGeography } from './geography.ts';

const file = new URL('/IEEE39/IEEE39.case.json', process.argv[2]);
const origin = 'https://example.org';
const preflight = await fetch(file, { method: 'OPTIONS', headers: {
  Origin: origin, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'If-Match, If-None-Match, Range',
} });
assert.equal(preflight.status, 204, 'public library preflight');
assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), '*');
assert.match(preflight.headers.get('Access-Control-Allow-Methods') ?? '', /\bGET\b/);
assert.match(preflight.headers.get('Access-Control-Allow-Headers') ?? '', /\bIf-None-Match\b/i);
assert.match(preflight.headers.get('Access-Control-Allow-Headers') ?? '', /\bRange\b/i);

assert.match(preflight.headers.get('Access-Control-Allow-Headers') ?? '', /\bIf-Match\b/i);
for (const path of ['IEEE39/states/IEEE39.state.json', 'WECC240/partitions/WECC240.partition.json']) {
  const resource = await fetch(new URL('/' + path, file), { method: 'HEAD' });
  assert.equal(resource.status, 200, path);
  assert.match(resource.headers.get('Content-Type') ?? '', /^application\/json/);
}
const head = await fetch(file, { method: 'HEAD', headers: { Origin: origin } });
assert.equal(head.status, 200, file.href);
assert.equal(head.headers.get('Access-Control-Allow-Origin'), '*');
assert.match(head.headers.get('Access-Control-Expose-Headers') ?? '', /\bETag\b/i);
assert.match(head.headers.get('Content-Type') ?? '', /^application\/json/);
const tag = head.headers.get('ETag');
assert.ok(tag, 'missing public library validator');
const cached = await fetch(file, { headers: { Origin: origin, 'If-None-Match': tag } });
assert.equal(cached.status, 304, 'public conditional read');
assert.equal(cached.headers.get('Access-Control-Allow-Origin'), '*');
await verifyGeography(new URL('/', file), origin);
console.log(`Verified public library reads at ${file.origin}`);
