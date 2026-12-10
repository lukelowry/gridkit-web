import assert from 'node:assert/strict';

const file = new URL('/IEEE39/IEEE39.case.json', process.argv[2]);
const origin = 'https://example.org';
const preflight = await fetch(file, { method: 'OPTIONS', headers: {
  Origin: origin, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'If-None-Match',
} });
assert.equal(preflight.status, 204, 'public library preflight');
assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), '*');
assert.match(preflight.headers.get('Access-Control-Allow-Methods') ?? '', /\bGET\b/);
assert.match(preflight.headers.get('Access-Control-Allow-Headers') ?? '', /\bIf-None-Match\b/i);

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
const part = await fetch(file, { headers: { Origin: origin, Range: 'bytes=0-0' } });
assert.equal(part.status, 206, 'public range read');
assert.match(part.headers.get('Content-Range') ?? '', /^bytes 0-0\/\d+$/);
assert.match(part.headers.get('Access-Control-Expose-Headers') ?? '', /\bContent-Range\b/i);
console.log(`Verified public library reads at ${file.origin}`);
