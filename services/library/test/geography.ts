import { naturalEarth } from '@gridkit/library/geography';
import assert from 'node:assert/strict';

/** Direct library reads and web service bindings must both serve the archive by byte range. */
export async function verifyGeography(base: URL, origin?: string) {
  const url = new URL(naturalEarth.path, base);
  const response = await fetch(url, { headers: { Range: 'bytes=0-7', ...origin && { Origin: origin } } });
  assert.equal(response.status, 206, url.href);
  assert.match(response.headers.get('Content-Range') ?? '', /^bytes 0-7\/[1-9]\d*$/);
  assert.match(response.headers.get('Content-Type') ?? '', /^application\/vnd\.pmtiles\b/);
  if (origin) {
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
    assert.match(response.headers.get('Access-Control-Expose-Headers') ?? '', /\bContent-Range\b/i);
  }
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from('PMTiles\x03'));
}
