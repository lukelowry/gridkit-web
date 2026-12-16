import { afterEach, expect, it, vi } from 'vitest';
import { libraryConfigOf, LibraryError } from '../index.js';
import { connect } from './index.js';

afterEach(() => vi.unstubAllGlobals());

/** A library service at /api/library/, answering by what is asked of it. */
function service(answer: (path: string) => Response | unknown) {
  const fetch = vi.fn(async (url: string, _init?: RequestInit) => {
    const value = answer(new URL(url, 'http://local').pathname);
    return value instanceof Response ? value : Response.json(value);
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

it.each([
  ['no route', () => new Response(null, { status: 404 })],
  ['a static site answering with its page', () => new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html' } })],
])('finds no library behind %s', async (_where, answer) => {
  const fetch = service(answer);
  expect(await connect({ base: 'https://ui.test/workspace/api/library/' })).toBeNull();
  expect(fetch).toHaveBeenCalledWith('https://ui.test/workspace/api/library/', expect.objectContaining({ cache: 'no-store' }));
});

it('says why a library it was pointed at does not answer, in its own words', async () => {
  service(() => Response.json({ code: 'unavailable', message: 'Cannot reach the library service at http://127.0.0.1:8082.' }, { status: 502 }));
  await expect(connect({ base: '/api/library/' })).rejects.toMatchObject({ code: 'unavailable', message: 'Cannot reach the library service at http://127.0.0.1:8082.' });
  service(() => new Response('', { status: 500 }));
  await expect(connect({ base: '/api/library/' })).rejects.toEqual(new LibraryError('unavailable', 'The library answered 500.'));
});

it('reads Caddy and R2 listing entries and revalidates the folder each time', async () => {
  const fetch = service(() => [
    { name: 'IEEE39.case.json', size: 3, mod_time: '2026-11-01T00:00:00Z', is_dir: false },
    { name: 'states/', size: 0, is_dir: true },
    { name: 'WECC/', size: 0, is_dir: true },
  ]);
  const library = (await connect({ base: '/api/library' }))!;
  const items = await library.list('IEEE/IEEE 39/');
  expect(items).toEqual([
    { name: 'IEEE39.case.json', folder: false, size: 3 },
    { name: 'states', folder: true, size: 0 },
    { name: 'WECC', folder: true, size: 0 },
  ]);
  expect(fetch.mock.calls.at(-1)![0]).toBe('/api/library/IEEE/IEEE%2039/');
  expect(fetch.mock.calls.at(-1)![1]).toMatchObject({ cache: 'no-cache' });
});

it.each([
  { name: 'IEEE14.case.json', size: -1, is_dir: false },
  { name: 'IEEE14.case.json', size: 1, mod_time: 0, is_dir: false },
  { name: 'Odd/', size: 0, is_dir: false },
  { name: 'Odd', size: 0, is_dir: true },
  { name: 'nested/child/', size: 0, is_dir: true },
  { name: '../', size: 0, is_dir: true },
])('rejects the entire listing when an entry is invalid: %o', async invalid => {
  service(path => path === '/api/library/' ? [] : [{ name: 'valid/', size: 0, is_dir: true }, invalid]);
  await expect((await connect({ base: '/api/library/' }))!.list('IEEE/')).rejects.toMatchObject({ code: 'protocol' });
});

it('reads a file beneath a folder, counting its bytes as they arrive, and says what the library says when it cannot', async () => {
  const fetch = service(path => path === '/api/library/' ? [] : path.endsWith('missing.case.json')
    ? Response.json({ code: 'missing', message: 'The library has no such file.' }, { status: 404 }) : { header: {} });
  const library = (await connect({ base: '/api/library/' }))!, counted: number[] = [];
  const file = await library.read('IEEE/IEEE 14.case.json', { progress: received => counted.push(received) });
  expect(file.name).toBe('IEEE 14.case.json');
  expect(await file.text()).toBe('{"header":{}}');
  expect(counted.at(-1)).toBe(13);
  expect(fetch.mock.calls.at(-1)![0]).toBe('/api/library/IEEE/IEEE%2014.case.json');
  await expect(library.read('missing.case.json')).rejects.toEqual(new LibraryError('missing', 'The library has no such file.'));
});

it('reads only the requested bytes and rejects a service that ignores the range', async () => {
  const bytes = '0123456789';
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (new URL(url, 'http://local').pathname === '/api/library/') return Response.json([]);
    const [, from, to] = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init?.headers).get('Range') ?? '')!;
    return url.includes('whole') ? new Response(bytes) : new Response(bytes.slice(Number(from), Number(to) + 1), { status: 206,
      headers: { 'Content-Type': 'application/vnd.pmtiles', 'Content-Range': `bytes ${url.includes('wrong') ? 0 : from}-${Math.min(Number(to), bytes.length - 1)}/${bytes.length}` } });
  });
  vi.stubGlobal('fetch', fetch);
  const library = (await connect({ base: '/api/library/' }))!;
  const part = await library.read('geography/regions.pmtiles', { range: [2, 6] });
  expect(new Headers(fetch.mock.calls.at(-1)![1]!.headers).get('Range')).toBe('bytes=2-5');
  expect([part.type, await part.text()]).toEqual(['application/vnd.pmtiles', '2345']);
  await expect(library.read('whole.pmtiles', { range: [2, 6] })).rejects.toMatchObject({ code: 'protocol' });
  await expect(library.read('wrong.pmtiles', { range: [2, 6] })).rejects.toMatchObject({ code: 'protocol' });
  expect(await (await library.read('short.pmtiles', { range: [8, 16] })).text()).toBe('89');
});

it('reads favorites and collections together, with an optional library.yml', async () => {
  let info = new Response('favorites: [TwoArea]\ncollections:\n  IEEE: [IEEE/IEEE39]\n', { headers: { 'Content-Type': 'application/yaml' } });
  const fetch = service(path => path === '/api/library/library.yml' ? info : []);
  const library = (await connect({ base: '/api/library/' }))!;
  expect(await libraryConfigOf(library)).toEqual({ favorites: ['TwoArea/TwoArea.case.json'], collections: { IEEE: ['IEEE/IEEE39/IEEE39.case.json'] } });
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/library/', '/api/library/library.yml']);
  info = new Response(null, { status: 404 });
  expect(await libraryConfigOf(library)).toEqual({});
  info = Response.json({ code: 'authentication', message: 'Library authentication required.' }, { status: 401 });
  await expect(libraryConfigOf(library)).rejects.toMatchObject({ code: 'authentication' });
});

it('validates the root on connect and serves it once before revalidating', async () => {
  const fetch = service(() => []);
  const library = (await connect({ base: '/api/library/' }))!;
  await library.list('');
  expect(fetch).toHaveBeenCalledTimes(1);
  await library.list('');
  expect(fetch).toHaveBeenCalledTimes(2);
  service(() => [{ name: '../', size: 1, is_dir: true }]);
  await expect(connect({ base: '/api/library/' })).rejects.toMatchObject({ code: 'protocol' });
});

it('pins range reads to one revision and rejects changed or unvalidated bytes', async () => {
  let tag = '"first"', status = 206;
  const fetch = service(path => path.endsWith('/') ? [] : new Response('x', {
    status, headers: { ETag: tag, 'Content-Range': 'bytes 0-0/10' },
  }));
  const library = (await connect({ base: '/api/library/' }))!;
  const revision = {}, read = () => library.read('geography/map.pmtiles', { revision, range: [0, 1] });
  expect(await (await read()).text()).toBe('x');
  expect(revision).toEqual({ etag: tag });
  status = 412;
  await expect(read()).rejects.toMatchObject({ code: 'changed' });
  expect(new Headers(fetch.mock.calls.at(-1)![1]?.headers).get('If-Match')).toBe('"first"');
  status = 206;
  tag = '"second"';
  await expect(read()).rejects.toMatchObject({ code: 'changed' });
  tag = 'W/"second"';
  await expect(read()).rejects.toMatchObject({ code: 'protocol' });
});
