import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import checksums from './checksums.json' with { type: 'json' };
import { casePath, contentType, inventorySchema, inventoryFile, libraryFileUrl, type Inventory } from 'library';
import { mapFiles } from 'library/node';
import { libraryUrl, webUrl } from '../../url.ts';

const origin = webUrl.origin;

export function publicPaths({ files, cases, configError }: Inventory) {
  assert.ok(!configError, configError);
  assert.ok(files.some(file => file.path.endsWith('.case.json')), 'The public library must contain a case.');
  const paths = new Set(files.map(file => file.path));
  for (const folder of [...cases?.favorites ?? [], ...Object.values(cases?.collections ?? {}).flat()])
    assert.ok(paths.has(casePath(folder)), 'Missing configured case ' + folder);
  return paths;
}

function publicHeaders(headers: Headers) {
  assert.equal(headers.get('Access-Control-Allow-Origin'), '*');
  assert.match(headers.get('Access-Control-Expose-Headers') ?? '', /\bETag\b/i);
}

export async function readIndex(base: URL) {
  const response = await fetch(libraryFileUrl(base, inventoryFile), { headers: { Origin: origin }, cache: 'no-store' });
  if (response.status === 404) {
    await response.body?.cancel();
    return null;
  }
  assert.equal(response.status, 200, inventoryFile);
  publicHeaders(response.headers);
  assert.match(response.headers.get('Content-Type') ?? '', /^application\/json\b/);
  return inventorySchema.parse(await response.json());
}

export async function metadata(base: URL, path: string) {
  const head = await fetch(libraryFileUrl(base, path), { method: 'HEAD', cache: 'no-store', headers: { Origin: origin, 'Accept-Encoding': 'identity' } });
  if (head.status === 404) return null;
  assert.equal(head.status, 200, path);
  return head.headers.get('Content-Type')?.split(';')[0] === contentType(path) ? head.headers : null;
}

export async function verifyLibrary(base: URL, expected?: Inventory) {
  const preflight = await fetch(base, { method: 'OPTIONS', headers: {
    Origin: origin, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'If-Match, If-None-Match, Range',
  } });
  assert.equal(preflight.status, 204, 'public library preflight');
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), '*');
  assert.match(preflight.headers.get('Access-Control-Allow-Methods') ?? '', /\bGET\b/);
  const allowed = preflight.headers.get('Access-Control-Allow-Headers')?.toLowerCase().split(/\s*,\s*/);
  for (const header of ['if-match', 'if-none-match', 'range']) assert.ok(allowed?.includes(header), header);

  const inventory = await readIndex(base);
  assert.ok(inventory, 'Missing ' + libraryFileUrl(base, inventoryFile));
  if (expected) assert.deepEqual(inventory, expected, 'Published inventory differs from the staged library.');
  publicPaths(inventory);
  const { files } = inventory;
  const tags = await mapFiles(files, async ({ path, size }) => {
    const headers = await metadata(base, path);
    assert.ok(headers, 'Missing file or wrong content type for ' + path);
    publicHeaders(headers);
    if (!headers.has('Content-Encoding')) assert.equal(headers.get('Content-Length'), String(size), path);
    const etag = headers.get('ETag');
    assert.ok(etag, 'Missing ETag for ' + path);
    if (path.endsWith('.pmtiles')) await verifyGeography(libraryFileUrl(base, path));
    return etag;
  });
  const cached = await fetch(libraryFileUrl(base, files[0]!.path), { headers: { Origin: origin, 'If-None-Match': tags[0]! } });
  assert.equal(cached.status, 304, 'conditional read');
  publicHeaders(cached.headers);
  return files.length;
}

async function verifyGeography(url: string) {
  const headers = { Range: 'bytes=0-7', Origin: origin };
  const response = await fetch(url, { headers });
  assert.equal(response.status, 206, url);
  assert.match(response.headers.get('Content-Range') ?? '', /^bytes 0-7\/[1-9]\d*$/);
  assert.match(response.headers.get('Content-Type') ?? '', /^application\/vnd\.pmtiles\b/);
  publicHeaders(response.headers);
  assert.match(response.headers.get('Access-Control-Expose-Headers') ?? '', /\bContent-Range\b/i);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from('PMTiles\x03'), 'Invalid PMTiles header at ' + url);
  const etag = response.headers.get('ETag');
  assert.ok(etag && /^".*"$/.test(etag), 'The map needs a strong ETag for consistent range reads');
  const same = await fetch(url, { headers: { ...headers, 'If-Match': etag } });
  assert.equal(same.status, 206, 'conditional map range');
  assert.equal(same.headers.get('ETag'), etag);
  await same.body?.cancel();
  const changed = await fetch(url, { headers: { ...headers, 'If-Match': '"unpublished-map"' } });
  assert.equal(changed.status, 412, 'a replaced map must invalidate outstanding range reads');
}

export async function verifyContents(base: URL, files: Record<string, string>) {
  await mapFiles(Object.entries(files), async ([path, expected]) => {
    const response = await fetch(libraryFileUrl(base, path), { cache: 'no-store', redirect: 'error' });
    assert.equal(response.status, 200, path);
    assert.ok(response.body, path);
    const digest = createHash('sha256');
    for await (const chunk of response.body) digest.update(chunk);
    assert.equal(digest.digest('hex'), expected, 'Unexpected library content at ' + path);
  });
}

export async function verifyRelease() {
  const count = await verifyLibrary(libraryUrl);
  await verifyContents(libraryUrl, checksums);
  console.log(`Verified ${count} library files and the index at ${libraryUrl}`);
}

if (import.meta.main) await verifyRelease();
