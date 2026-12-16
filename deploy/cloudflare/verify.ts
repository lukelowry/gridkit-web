import assert from 'node:assert/strict';
import { verifyLibrary } from '../library.ts';

const base = new URL(process.argv[2]!);
const origin = 'https://example.org';
const preflight = await fetch(base, { method: 'OPTIONS', headers: {
  Origin: origin, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'If-Match, If-None-Match, Range',
} });
assert.equal(preflight.status, 204, 'public library preflight');
assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), '*');
assert.match(preflight.headers.get('Access-Control-Allow-Methods') ?? '', /\bGET\b/);
assert.match(preflight.headers.get('Access-Control-Allow-Headers') ?? '', /\bIf-None-Match\b/i);
assert.match(preflight.headers.get('Access-Control-Allow-Headers') ?? '', /\bRange\b/i);
assert.match(preflight.headers.get('Access-Control-Allow-Headers') ?? '', /\bIf-Match\b/i);
await verifyLibrary(base, origin);
console.log(`Verified public library reads at ${base}`);
