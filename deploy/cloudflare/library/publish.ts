import assert from 'node:assert/strict';
import { hash } from 'node:crypto';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { contentType, inventoryFile, libraryFileUrl } from 'library';
import { caseFiles, localFile, type Catalog, type snapshot } from './catalog.ts';
import deployment from './wrangler.json' with { type: 'json' };
import { libraryUrl } from '../../url.ts';

export function cloudflare(account: string, token: string) {
  assert.match(account, /^[0-9a-f]{32}$/);
  assert.ok(token, 'Missing Cloudflare token');
  return async (path: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set('Authorization', 'Bearer ' + token);
    const response = await fetch('https://api.cloudflare.com/client/v4/accounts/' + account + path,
      { ...init, headers, redirect: 'error' });
    assert.ok(response.ok || (!init && response.status === 404), path + ' returned HTTP ' + response.status);
    return response;
  };
}

type Cloudflare = ReturnType<typeof cloudflare>;

async function published(path: string, expected: string) {
  const response = await fetch(libraryFileUrl(libraryUrl, path), { redirect: 'error', cache: 'no-store' });
  assert.ok(response.ok, 'Cannot read ' + path);
  const data = await response.bytes();
  assert.equal(hash('sha256', data), expected, 'Unpublished or changed file: ' + path);
  return data;
}

async function local(root: string, path: string) {
  return localFile(root, path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
}

export async function pull(root: string, files: Catalog, folder: string) {
  for (const path of caseFiles(files, folder)) {
    const expected = files[path]!.sha256;
    const bytes = await local(root, path);
    if (bytes) {
      assert.equal(hash('sha256', bytes), expected, 'Local changes at ' + path);
      continue;
    }
    const data = await published(path, expected);
    const target = join(root, path);
    await mkdir(dirname(target), { recursive: true });
    assert.equal(await realpath(dirname(target)), dirname(target));
    await writeFile(target, data, { flag: 'wx' });
  }
}

const objectPath = (bucket: string, path: string) => '/r2/buckets/' + bucket + '/objects/' + encodeURIComponent(path);

export async function readStaged(api: Cloudflare, bucket: string, path: string, expected: string) {
  const response = await api(objectPath(bucket, path));
  if (response.status === 404) {
    await response.body?.cancel();
    return null;
  }
  const bytes = await response.bytes();
  assert.equal(hash('sha256', bytes), expected, 'Unexpected staged file ' + path);
  return bytes;
}

export async function stage(root: string, target: ReturnType<typeof snapshot>, api: Cloudflare) {
  const { bucket, checksums, index } = target;
  const settings = await api('/workers/scripts/' + deployment.name + '/settings');
  const { result } = await settings.json();
  const live = result.bindings.find((item: { name: string }) => item.name === 'LIBRARY');
  assert.ok(live?.type === 'r2_bucket' && live.bucket_name, 'Missing live library binding');
  assert.notEqual(bucket, live.bucket_name, 'This library is already live.');

  const existing = await api('/r2/buckets/' + bucket);
  await existing.body?.cancel();
  let uploaded = 0;
  for (const [path, expected] of Object.entries(checksums)) {
    if (existing.ok && await readStaged(api, bucket, path, expected)) continue;
    const bytes = path === inventoryFile ? Buffer.from(index)
      : await local(root, path) ?? await published(path, expected);
    assert.equal(hash('sha256', bytes), expected, 'Local changes at ' + path);
    if (!existing.ok && !uploaded) {
      const created = await api('/r2/buckets', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: bucket }) });
      await created.body?.cancel();
    }
    const saved = await api(objectPath(bucket, path), {
      method: 'PUT', headers: { 'Content-Type': contentType(path) }, body: bytes,
    });
    await saved.body?.cancel();
    assert.ok(await readStaged(api, bucket, path, expected), 'Missing staged file ' + path);
    uploaded++;
  }
  return uploaded;
}
