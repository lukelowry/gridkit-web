import { afterEach, expect, it, vi } from 'vitest';
import { createLibrary } from '../src/index.ts';

const base = new URL('https://ui.test/api/library/');
afterEach(() => vi.unstubAllGlobals());

it.each([
  new Response(null, { status: 404 }),
  new Response('<html>', { headers: { 'Content-Type': 'text/html' } }),
  new Response('{'),
  Response.json({ files: [{ path: '../example.case.msgpack', size: 1 }] }),
])('keeps a configured library retryable after a bad response', async response => {
  const fetch = vi.fn().mockResolvedValueOnce(response).mockResolvedValueOnce(Response.json({ files: [] }));
  vi.stubGlobal('fetch', fetch);
  const library = createLibrary(base);
  expect(fetch).not.toHaveBeenCalled();
  await expect(library.list()).rejects.toMatchObject({ name: 'LibraryError' });
  const signal = new AbortController().signal;
  expect((await library.list(signal)).cases).toEqual([]);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch).toHaveBeenLastCalledWith(base.href + 'index.json', { cache: 'no-cache', signal });
});

it('rejects invalid paths before fetching, encodes segments and counts decoded bytes', async () => {
  const bytes = new Uint8Array([0x81, 0xa6, ...new TextEncoder().encode('header'), 0x80]);
  const fetch = vi.fn().mockResolvedValueOnce(new Response(bytes)).mockResolvedValueOnce(new Response(bytes))
    .mockResolvedValueOnce(Response.json({ message: 'File missing.' }, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ message: 'File missing.' }, { status: 404 }));
  vi.stubGlobal('fetch', fetch);
  const library = createLibrary(base), progress = vi.fn();
  await expect(library.read('cases/A/A.case.json')).rejects.toMatchObject({ code: 'invalid' });
  await expect(library.read('cases/../A/A.case.msgpack')).rejects.toMatchObject({ code: 'invalid' });
  expect(fetch).not.toHaveBeenCalled();
  const file = await library.read('cases/IEEE/IEEE 14/IEEE 14.case.msgpack', { progress });
  expect(file.name).toBe('IEEE 14.case.msgpack');
  if (!('index' in file)) throw new Error('Expected separate library files');
  expect(new Uint8Array(await file.index.arrayBuffer())).toEqual(bytes);
  expect(new Uint8Array(await file.data.arrayBuffer())).toEqual(bytes);
  expect(progress).toHaveBeenLastCalledWith(bytes.length * 2);
  expect(fetch.mock.calls[0]![0]).toBe(base.href + 'cases/IEEE/IEEE%2014/IEEE%2014.case.index.msgpack');
  expect(fetch.mock.calls[1]![0]).toBe(base.href + 'cases/IEEE/IEEE%2014/IEEE%2014.case.msgpack');
  await expect(library.read('cases/A/A.case.msgpack')).rejects.toMatchObject({ code: 'missing', message: 'File missing.' });
});
