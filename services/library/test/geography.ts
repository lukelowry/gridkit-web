import { naturalEarth } from '@gridkit/library/geography';
import { fileDigest, matchesFile } from '../digest.ts';
import assert from 'node:assert/strict';

/** Direct library reads and web service bindings must both serve the archive by byte range. */
export async function verifyGeography(base: URL, origin?: string) {
  const url = new URL(naturalEarth.path, base);
  const digest = await fileDigest(new URL('../../../library/' + naturalEarth.path, import.meta.url));
  assert.ok(await matchesFile(url, digest, 'application/vnd.pmtiles'), 'The published map differs from ' + naturalEarth.path);
  const headers = { Range: 'bytes=0-7', ...origin && { Origin: origin } };
  const response = await fetch(url, { headers });
  assert.equal(response.status, 206, url.href);
  assert.match(response.headers.get('Content-Range') ?? '', /^bytes 0-7\/[1-9]\d*$/);
  assert.match(response.headers.get('Content-Type') ?? '', /^application\/vnd\.pmtiles\b/);
  if (origin) {
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
    assert.match(response.headers.get('Access-Control-Expose-Headers') ?? '', /\bContent-Range\b/i);
  }
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from('PMTiles\x03'));
  const etag = response.headers.get('ETag');
  assert.ok(etag && /^".*"$/.test(etag), 'The map needs a strong ETag for consistent range reads');
  const same = await fetch(url, { headers: { ...headers, 'If-Match': etag } });
  assert.equal(same.status, 206, 'conditional map range');
  assert.equal(same.headers.get('ETag'), etag);
  await same.body?.cancel();
  const changed = await fetch(url, { headers: { ...headers, 'If-Match': '"unpublished-archive"' } });
  assert.equal(changed.status, 412, 'a replaced map must invalidate outstanding range reads');
}
