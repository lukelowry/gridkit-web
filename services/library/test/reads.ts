import assert from 'node:assert/strict';
import { libraryConfigFile, parseLibraryConfig } from '@gridkit/library/layout';
import { requiredFiles, served } from '../inventory.ts';
import { verifyGeography } from './geography.ts';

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
