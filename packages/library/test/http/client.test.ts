import { afterEach, expect, it, vi } from 'vitest';
import { LibraryError } from '../../src/index.js';
import { openLibrary } from '../../src/http/client.ts';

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
  expect(await openLibrary('https://ui.test/workspace/api/library/')).toBeNull();
  expect(fetch).toHaveBeenCalledWith('https://ui.test/workspace/api/library/index.json', expect.objectContaining({ cache: 'no-store' }));
});

it('says why a library it was pointed at does not answer, in its own words', async () => {
  service(() => Response.json({ code: 'unavailable', message: 'Cannot reach the library service at http://127.0.0.1:8082.' }, { status: 502 }));
  await expect(openLibrary('/api/library/')).rejects.toMatchObject({ code: 'unavailable', message: 'Cannot reach the library service at http://127.0.0.1:8082.' });
  service(() => new Response('', { status: 500 }));
  await expect(openLibrary('/api/library/')).rejects.toEqual(new LibraryError('unavailable', 'The library answered 500.'));
});

it.each([
  { path: 'case.json', size: -1 }, { path: 'bad/', size: 1 }, { path: '../../case.json', size: 1 },
  { path: '/absolute', size: 1 }, { path: 'hidden/.file', size: 1 }, { path: 'invalid', size: 1.5 },
])('rejects an invalid inventory entry: %o', async invalid => {
  service(() => ({ files: [invalid] }));
  await expect(openLibrary('/api/library/')).rejects.toMatchObject({ code: 'protocol' });
});

it('reads a file beneath a folder, counting its bytes as they arrive, and says what the library says when it cannot', async () => {
  const fetch = service(path => path === '/api/library/index.json' ? { files: [] } : path.endsWith('missing.case.json')
    ? Response.json({ code: 'missing', message: 'The library has no such file.' }, { status: 404 }) : { header: {} });
  const library = (await openLibrary('/api/library/'))!, counted: number[] = [];
  const file = await library.read('cases/IEEE/IEEE 14/IEEE 14.case.json', { progress: received => counted.push(received) });
  expect(file.name).toBe('IEEE 14.case.json');
  expect(await file.text()).toBe('{"header":{}}');
  expect(counted.at(-1)).toBe(13);
  expect(fetch.mock.calls.at(-1)![0]).toBe('/api/library/cases/IEEE/IEEE%2014/IEEE%2014.case.json');
  await expect(library.read('cases/missing/missing.case.json')).rejects.toEqual(new LibraryError('missing', 'The library has no such file.'));
});

it('loads settings with the inventory and refreshes in one request', async () => {
  const fetch = service(() => ({ files: [], cases: { favorites: ['Example'] } }));
  const library = (await openLibrary('/api/library/'))!;
  expect(library.inventory.cases?.favorites).toEqual(['Example']);
  expect(fetch).toHaveBeenCalledTimes(1);
  await library.refresh();
  expect(fetch).toHaveBeenCalledTimes(2);
});
