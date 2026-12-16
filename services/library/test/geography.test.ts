import { readFile } from 'node:fs/promises';
import { afterEach, expect, it, vi } from 'vitest';
import { naturalEarth } from '@gridkit/library/geography';
import { fileDigest, matchesFile } from '../digest.ts';
import { verifyGeography } from './geography.ts';

afterEach(() => vi.unstubAllGlobals());

it('checks archive delivery independently of the digest verified when publishing', async () => {
  const source = new URL('../../../library/' + naturalEarth.path, import.meta.url);
  const archive = await readFile(source), digest = await fileDigest(source);
  vi.stubGlobal('fetch', async (_url: URL, init: RequestInit) => {
    const headers = new Headers(init.headers), range = headers.has('Range');
    if (headers.has('If-Match') && headers.get('If-Match') !== '"multipart-2"') return new Response(null, { status: 412 });
    return new Response(init.method === 'HEAD' ? null : range ? archive.subarray(0, 8) : archive, {
      status: range ? 206 : 200, headers: { 'Content-Type': 'application/vnd.pmtiles', ETag: '"multipart-2"',
        'Content-Range': 'bytes 0-7/' + archive.length },
    });
  });
  const base = new URL('https://library.test/');
  const matches = () => matchesFile(new URL(naturalEarth.path, base), digest, 'application/vnd.pmtiles');
  expect(await matches()).toBe(true);
  await verifyGeography(base);
  archive[archive.length - 1] = archive.at(-1)! ^ 1;
  expect(await matches()).toBe(false);
  await verifyGeography(base);
  archive[0] = 0;
  await expect(verifyGeography(base)).rejects.toThrow();
});
