import assert from 'node:assert/strict';
import { createHash, hash } from 'node:crypto';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { AwsClient } from 'aws4fetch';
import { contentType, inventoryFile, libraryFileUrl } from 'library';
import { mapFiles } from 'library/node';
import { caseFiles, localFile, type Catalog, type snapshot } from './catalog.ts';
import deployment from './wrangler.json' with { type: 'json' };
import { libraryUrl } from '../../url.ts';

type Store = (bucket: string, path: string, init?: RequestInit) => Promise<Response>;
const encode = (path: string) => path.split('/').map(encodeURIComponent).join('/');

export async function remote() {
  const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token, AWS_ACCESS_KEY_ID: accessKeyId,
    AWS_SECRET_ACCESS_KEY: secretAccessKey } = process.env;
  assert.ok(account && token && accessKeyId && secretAccessKey, 'Set Cloudflare account, Workers read token and R2 S3 credentials.');
  assert.match(account, /^[0-9a-f]{32}$/);
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/${deployment.name}/settings`, {
    headers: { Authorization: 'Bearer ' + token }, redirect: 'error',
  });
  assert.ok(response.ok, 'Cannot read the active library binding: HTTP ' + response.status);
  const { result } = await response.json();
  const binding = result.bindings.find((item: { name: string }) => item.name === 'LIBRARY');
  assert.equal(binding?.type, 'r2_bucket');
  const source: string = binding.bucket_name;
  assert.match(source, /^gridkit-library-[0-9a-f]{16}$/);
  const client = new AwsClient({ accessKeyId, secretAccessKey, region: 'auto', service: 's3', retries: 3 });
  const store: Store = (bucket, path, init) => client.fetch(
    `https://${account}.r2.cloudflarestorage.com/${bucket}/${encode(path)}`, { ...init, redirect: 'error' });
  return { source, store };
}

export async function pull(root: string, files: Catalog, folder: string) {
  const paths = caseFiles(files, folder);
  for (const path of paths) {
    const target = join(root, path);
    const bytes = await readFile(target).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (bytes) {
      assert.equal(hash('sha256', bytes), files[path]!.sha256, 'Local changes at ' + path);
      continue;
    }
    const response = await fetch(libraryFileUrl(libraryUrl, path), { redirect: 'error', cache: 'no-store' });
    assert.ok(response.ok, 'Cannot read ' + path);
    const data = await response.bytes();
    assert.equal(hash('sha256', data), files[path]!.sha256, 'Unpublished or changed file: ' + path);
    await mkdir(dirname(target), { recursive: true });
    assert.equal(await realpath(dirname(target)), dirname(target));
    await writeFile(target, data, { flag: 'wx' });
  }
}

async function inspect(store: Store, bucket: string, path: string) {
  const response = await store(bucket, path);
  if (response.status === 404) {
    await response.body?.cancel();
    return null;
  }
  assert.ok(response.ok && response.body, 'Cannot read ' + bucket + '/' + path);
  const digest = createHash('sha256');
  for await (const chunk of response.body) digest.update(chunk);
  return { sha256: digest.digest('hex'), etag: response.headers.get('etag') };
}

export async function stage(root: string, target: ReturnType<typeof snapshot>, source: string, store: Store) {
  const { bucket, checksums, index } = target;
  assert.notEqual(bucket, source, 'This library is already live.');
  const head = await store(bucket, '', { method: 'HEAD' });
  assert.ok(head.ok || head.status === 404, 'Cannot check ' + bucket);
  // Resolve all inputs before creating a bucket. A retry needs only unfinished files.
  const actions = await mapFiles(Object.keys(checksums), async path => {
    const existing = head.ok && await inspect(store, bucket, path);
    if (existing) {
      assert.equal(existing.sha256, checksums[path], 'Unexpected staged file ' + path);
      return null;
    }
    if (path !== inventoryFile) {
      const file = await inspect(store, source, path);
      if (file && file.sha256 === checksums[path] && file.etag) return { path, etag: file.etag };
      assert.equal(hash('sha256', await localFile(root, path)), checksums[path], 'Missing approved bytes for ' + path);
    }
    return { path, etag: null };
  });
  if (!head.ok) {
    const created = await store(bucket, '', { method: 'PUT' });
    assert.ok(created.ok, 'Cannot create ' + bucket);
    await created.body?.cancel();
  }
  let copied = 0, uploaded = 0;
  for (const action of actions) {
    if (!action) continue;
    const { path, etag } = action;
    let response: Response;
    if (etag) {
      copied++;
      response = await store(bucket, path, { method: 'PUT', headers: {
        'x-amz-copy-source': '/' + source + '/' + encode(path), 'x-amz-copy-source-if-match': etag,
      } });
    } else {
      uploaded++;
      const bytes = path === inventoryFile ? Buffer.from(index) : await localFile(root, path);
      assert.equal(hash('sha256', bytes), checksums[path], 'Changed during staging: ' + path);
      response = await store(bucket, path, { method: 'PUT', headers: { 'Content-Type': contentType(path) }, body: bytes });
    }
    assert.ok(response.ok && !(await response.text()).includes('<Error>'), 'Cannot stage ' + path);
    assert.equal((await inspect(store, bucket, path))?.sha256, checksums[path], 'Incorrect staged object ' + path);
  }
  return { copied, uploaded };
}
