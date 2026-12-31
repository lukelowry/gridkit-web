import { afterEach, expect, it, vi } from 'vitest';
import { createLibrary } from './index.js';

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

it('opens a listed file from its encoded path and counts decoded bytes', async () => {
  const bytes = new Uint8Array([0x81, 0xa6, ...new TextEncoder().encode('header'), 0x80]);
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ files: [
    { path: 'cases/IEEE/IEEE 14/IEEE 14.case.msgpack', size: bytes.length }, { path: 'cases/IEEE/IEEE 14/states/IEEE 14.state.msgpack', size: 1 },
  ] })).mockResolvedValueOnce(new Response(bytes)).mockResolvedValueOnce(Response.json({ message: 'File missing.' }, { status: 404 }));
  vi.stubGlobal('fetch', fetch);
  const [entry] = (await createLibrary(base).list()).cases, progress = vi.fn();
  const file = await entry!.open({ progress });
  expect(file.name).toBe('IEEE 14.case.msgpack');
  expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes);
  expect(progress).toHaveBeenLastCalledWith(bytes.length);
  expect(fetch.mock.calls[1]![0]).toBe(base.href + 'cases/IEEE/IEEE%2014/IEEE%2014.case.msgpack');
  await expect(entry!.inputs.state[0]!.open()).rejects.toMatchObject({ code: 'missing', message: 'File missing.' });
});
