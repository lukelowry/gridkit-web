import { afterEach, expect, it, vi } from 'vitest';
import { favoritesOf, folderOf, LibraryError } from '../index.js';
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

it('lists a folder as its items, folders only where listed as folders, revalidated each time', async () => {
  const fetch = service(() => [
    { name: 'IEEE39.case.json', size: 3, mod_time: '2026-11-01T00:00:00Z', is_dir: false },
    { name: 'IEEE39.state.json', size: 1, is_dir: false },
    { name: 'WECC/', size: 0, is_dir: true },
    // A folder must be listed as one.
    { name: 'Odd/', size: 0, is_dir: false },
  ]);
  const library = (await connect({ base: '/api/library' }))!;
  const items = await library.list('IEEE/IEEE 39/');
  expect(items).toEqual([
    { name: 'IEEE39.case.json', folder: false, size: 3, modified: new Date('2026-11-01T00:00:00Z') },
    { name: 'IEEE39.state.json', folder: false, size: 1, modified: null },
    { name: 'WECC', folder: true, size: 0, modified: null },
  ]);
  expect(fetch.mock.calls.at(-1)![0]).toBe('/api/library/IEEE/IEEE%2039/');
  expect(fetch.mock.calls.at(-1)![1]).toMatchObject({ cache: 'no-cache' });
  expect(folderOf('IEEE/IEEE 39/', items).cases[0]!.states.map(state => state.path)).toEqual(['IEEE/IEEE 39/IEEE39.state.json']);
});

it('refuses a listing it cannot read', async () => {
  service(path => path === '/api/library/' ? [] : [{ name: 'IEEE14.case.json', size: -1, is_dir: false }]);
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

it('reads favorites from library.json alone, and none where the service has no such file', async () => {
  let info: Response = Response.json({ favorites: ['IEEE/IEEE39/IEEE39.case.json'] });
  const fetch = service(path => path === '/api/library/library.json' ? info : []);
  const library = (await connect({ base: '/api/library/' }))!;
  expect(await favoritesOf(library)).toEqual(['IEEE/IEEE39/IEEE39.case.json']);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/library/', '/api/library/library.json']);
  info = new Response(null, { status: 404 });
  expect(await favoritesOf(library)).toEqual([]);
  info = Response.json({ code: 'authentication', message: 'Library authentication required.' }, { status: 401 });
  await expect(favoritesOf(library)).rejects.toMatchObject({ code: 'authentication' });
});
