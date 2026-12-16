import { expect, it } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createLibrary } from 'library';
import { filesystem } from '../src/filesystem.ts';

it('refreshes on disk changes and serves the same conditional and range reads as the public library', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'gridkit-library-')));
  try {
    const serve = createLibrary(filesystem(root));
    const ask = (name: string, headers: HeadersInit = {}, method = 'GET') =>
      serve(new Request('http://library/' + name, { headers, method }));
    expect(await (await ask('index.json')).json()).toEqual({ files: [] });
    await mkdir(join(root, 'geography'));
    const key = 'geography/example.pmtiles';
    await writeFile(join(root, key), '0123456789');
    await writeFile(join(root, '.notes'), 'hidden');
    await writeFile(join(root, 'library.yml'), 'geography: { default: a, sources: { map: { file: example.pmtiles } }, views: { a: { label: Map, layers: { map: [lines] } } } }');
    expect(await (await ask('index.json')).json()).toMatchObject({ files: [{ path: key, size: 10 }] });
    const head = await ask(key, {}, 'HEAD');
    expect(head.headers.get('Content-Length')).toBe('10');
    expect(head.headers.get('Content-Type')).toBe('application/vnd.pmtiles');
    expect(head.body).toBeNull();
    const tag = head.headers.get('ETag')!;
    expect((await ask(key, { 'If-None-Match': tag })).status).toBe(304);
    expect((await ask(key, { 'If-Match': '"other"' })).status).toBe(412);
    const part = await ask(key, { Range: 'bytes=2-4', 'If-Match': tag });
    expect(part.status).toBe(206);
    expect(part.headers.get('Content-Range')).toBe('bytes 2-4/10');
    expect(await part.text()).toBe('234');
    expect(await (await ask(key, { Range: 'bytes=-2' })).text()).toBe('89');
    expect((await ask(key, { Range: 'bytes=10-' })).status).toBe(416);
    expect((await ask(key, {}, 'PUT')).status).toBe(405);
    expect((await ask('.notes')).status).toBe(404);
    expect((await ask('geography%2F..%2F.notes')).status).toBe(404);
    expect((await ask('absent')).status).toBe(404);
  } finally { await rm(root, { recursive: true }); }
});
