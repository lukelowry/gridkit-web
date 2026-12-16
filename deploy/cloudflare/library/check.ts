import assert from 'node:assert/strict';
import { inventorySchema, inventoryFile } from 'library';
import { contentType } from 'library';

export function libraryUrl() {
  const url = process.env.LIBRARY_URL?.trim();
  if (!url) throw new Error('Set LIBRARY_URL to the public library.');
  return new URL(url.replace(/\/*$/, '/'));
}

export function fileUrl(base: URL, path: string) {
  return new URL(path.split('/').map(encodeURIComponent).join('/'), base);
}

export async function verifyLibrary(base: URL, origin?: string) {
  const headers = new Headers();
  if (origin) headers.set('Origin', origin);
  const response = await fetch(new URL(inventoryFile, base), { headers, cache: 'no-store' });
  assert.equal(response.status, 200, 'inventory');
  const inventory = inventorySchema.parse(await response.json());
  assert.ok(!inventory.configError, inventory.configError);
  for (const { path, size } of inventory.files) {
    const url = fileUrl(base, path);
    const head = await fetch(url, { method: 'HEAD', headers });
    assert.equal(head.status, 200, path);
    assert.equal(head.headers.get('Content-Type')?.split(';')[0], contentType(path), path);
    if (!head.headers.has('Content-Encoding')) assert.equal(head.headers.get('Content-Length'), String(size), path);
    if (origin) {
      assert.equal(head.headers.get('Access-Control-Allow-Origin'), '*');
      assert.match(head.headers.get('Access-Control-Expose-Headers') ?? '', /\bETag\b/i);
    }
    if (path.endsWith('.pmtiles')) await verifyGeography(url, origin);
  }
  const sample = inventory.files[0];
  if (!sample) return;
  const url = fileUrl(base, sample.path);
  const tag = (await fetch(url, { method: 'HEAD', headers })).headers.get('ETag');
  assert.ok(tag, 'missing library validator');
  headers.set('If-None-Match', tag);
  const cached = await fetch(url, { headers });
  assert.equal(cached.status, 304, 'conditional read');
  if (origin) assert.equal(cached.headers.get('Access-Control-Allow-Origin'), '*');
}

export async function verifyGeography(url: URL, origin?: string) {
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
  const changed = await fetch(url, { headers: { ...headers, 'If-Match': '"unpublished-map"' } });
  assert.equal(changed.status, 412, 'a replaced map must invalidate outstanding range reads');
}
