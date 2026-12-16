import assert from 'node:assert/strict';
import { inventorySchema } from '@gridkit/library/catalog';
import { libraryConfigFile, parseLibraryConfig } from '@gridkit/library/config';
import { naturalEarth } from '@gridkit/library/geography';
import { caseFolders, casePath, inventoryFile } from '@gridkit/library/layout';

/** Each public case has a default file in each input folder. */
export function requiredFiles(name: string) {
  const inputs = Object.entries(caseFolders).map(([folder, kind]) => `${name}/${folder}/${name}.${kind}.json`);
  return [casePath(name), ...inputs] as const;
}

export async function served(base: URL): Promise<string[]> {
  const answer = await fetch(new URL(inventoryFile, base), { cache: 'no-cache' });
  if (!answer.ok) throw new Error('Library inventory returned HTTP ' + answer.status);
  return inventorySchema.parse(await answer.json()).map(item => item.path);
}

/** Probe a listed case through the same library URL that the browser uses. */
export async function verifyLibrary(base: URL, origin?: string) {
  const files = new Set(await served(base));
  const folders = new Set([...files].map(path => path.split('/')[0]!));
  const sample = Array.from(folders, requiredFiles).find(paths => paths.every(path => files.has(path)));
  assert.ok(sample, 'No case lists both a default state and a default partition at ' + base);
  const headers = new Headers();
  if (origin) headers.set('Origin', origin);
  if (files.has(libraryConfigFile)) {
    const response = await fetch(new URL(libraryConfigFile, base), { headers });
    assert.equal(response.status, 200, libraryConfigFile);
    assert.match(response.headers.get('Content-Type') ?? '', /^application\/yaml/);
    await parseLibraryConfig(await response.text());
  }
  const [head] = await Promise.all(sample.map(async path => {
    const response = await fetch(new URL(path, base), { method: 'HEAD', headers });
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get('Content-Type') ?? '', /^application\/json/);
    if (origin) {
      assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
      assert.match(response.headers.get('Access-Control-Expose-Headers') ?? '', /\bETag\b/i);
    }
    return response;
  }));
  const tag = head!.headers.get('ETag');
  assert.ok(tag, 'missing library validator');
  headers.set('If-None-Match', tag);
  const cached = await fetch(new URL(sample[0], base), { headers });
  assert.equal(cached.status, 304, 'conditional read');
  if (origin) assert.equal(cached.headers.get('Access-Control-Allow-Origin'), '*');
  await verifyGeography(base, origin);
}

/** Direct library reads and web service bindings must both serve the archive by byte range. */
export async function verifyGeography(base: URL, origin?: string) {
  const url = new URL(naturalEarth.path, base);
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
