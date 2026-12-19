import assert from 'node:assert/strict';
import { createHash, hash } from 'node:crypto';
import { contentType, inventorySchema, inventoryFile, libraryFileUrl } from 'library';
import { mapFiles } from 'library/node';
import { publicPaths } from './catalog.ts';
import { libraryUrl, webUrl } from '../../url.ts';

// App releases check compatibility. Library publishes also verify every byte.
export async function verifyLibrary(base: URL, checksums?: Record<string, string>) {
  async function read(path: string, method: 'GET' | 'HEAD') {
    const response = await fetch(libraryFileUrl(base, path), {
      method, headers: { Origin: webUrl.origin }, cache: 'no-store', redirect: 'error',
    });
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*', path);
    assert.equal(response.headers.get('Content-Type')?.split(';')[0], contentType(path), path);
    return response;
  }

  const index = await (await read(inventoryFile, 'GET')).bytes();
  if (checksums) assert.equal(hash('sha256', index), checksums[inventoryFile], 'Unexpected library index');
  const inventory = inventorySchema.parse(JSON.parse(new TextDecoder().decode(index)));
  publicPaths(inventory);
  await mapFiles(inventory.files, async ({ path, size }) => {
    const response = await read(path, checksums ? 'GET' : 'HEAD');
    if (!response.headers.has('Content-Encoding')) assert.equal(response.headers.get('Content-Length'), String(size), path);
    if (checksums) {
      assert.ok(response.body, path);
      const digest = createHash('sha256');
      for await (const chunk of response.body) digest.update(chunk);
      assert.equal(digest.digest('hex'), checksums[path], 'Unexpected library content at ' + path);
    }
  });
  return inventory.files.length;
}

if (import.meta.main) await verifyLibrary(libraryUrl);
