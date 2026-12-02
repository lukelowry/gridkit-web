import { expect, it } from 'vitest';
import worker, { type Bucket } from './worker.ts';

const uploaded = new Date('2026-11-01T00:00:00Z');
/** An R2 bucket holding `files`, answering as R2 does: a page at a time, and no body where a precondition fails. */
function bucket(files: Record<string, string>, size = 2): Bucket {
  const etag = (key: string) => `"${key}"`;
  return {
    async list({ prefix, delimiter, cursor }) {
      const keys = Object.keys(files).filter(key => key.startsWith(prefix)).sort();
      const items = [...new Set(keys.map(key => {
        const rest = key.slice(prefix.length), end = rest.indexOf(delimiter);
        return end < 0 ? key : prefix + rest.slice(0, end + 1);
      }))];
      const start = Number(cursor ?? 0), page = items.slice(start, start + size), more = start + size < items.length;
      return { objects: page.filter(item => item in files).map(key => ({ key, size: files[key]!.length, uploaded })),
        delimitedPrefixes: page.filter(item => !(item in files)), truncated: more, ...more && { cursor: String(start + size) } };
    },
    async get(key, { onlyIf }) {
      if (!(key in files)) return null;
      const file = { httpEtag: etag(key), uploaded, size: files[key]!.length };
      return onlyIf.get('if-none-match') === file.httpEtag ? file : { ...file, body: new Response(files[key]).body! };
    },
  };
}
const library = { LIBRARY: bucket({ 'IEEE39/IEEE39.case.json': '{"a":1}', 'IEEE39/IEEE39.state.json': '{}', 'WECC240/WECC240.case.json': '{}', '.hidden': 'x' }) };
const ask = (path: string, init?: RequestInit, env: Parameters<typeof worker.fetch>[1] = library) =>
  worker.fetch(new Request(`https://library.test${path}`, init), env);

it("lists each folder as the library image's file server lists one, across pages", async () => {
  expect(await (await ask('/')).json()).toEqual([
    { name: 'IEEE39/', size: 0, is_dir: true },
    { name: 'WECC240/', size: 0, is_dir: true },
  ]);
  expect(await (await ask('/IEEE39/')).json()).toEqual([
    { name: 'IEEE39.case.json', size: 7, mod_time: uploaded.toISOString(), is_dir: false },
    { name: 'IEEE39.state.json', size: 2, mod_time: uploaded.toISOString(), is_dir: false },
  ]);
  expect((await ask('/missing/')).status).toBe(404);
});

it('serves a file with its validator, and not again while it is unchanged', async () => {
  const file = await ask('/IEEE39/IEEE39.case.json');
  expect(file.headers.get('content-type')).toBe('application/json');
  expect(file.headers.get('cache-control')).toBe('no-cache');
  expect(await file.text()).toBe('{"a":1}');
  const unchanged = await ask('/IEEE39/IEEE39.case.json', { headers: { 'If-None-Match': file.headers.get('etag')! } });
  expect(unchanged.status).toBe(304);
  expect(unchanged.body).toBeNull();
  expect((await ask('/IEEE39/IEEE39.case.json', { method: 'HEAD' })).body).toBeNull();
  const missing = await ask('/IEEE39/missing.case.json');
  expect(missing.status).toBe(404);
  expect(await missing.json()).toEqual({ code: 'missing', message: 'The library has no such file.' });
});

it('distinguishes a failed precondition from a cache hit for the same R2 object', async () => {
  const metadata = { httpEtag: '"v,1"', uploaded: new Date('2026-11-01T00:00:00.800Z'), size: 17 };
  const last = metadata.uploaded.toUTCString(), past = new Date(0).toUTCString();
  const cases: [Record<string, string>, number][] = [
    [{ 'If-Unmodified-Since': last }, 200],
    [{ 'If-Modified-Since': last }, 304],
    [{ 'If-Modified-Since': past }, 200],
    [{ 'If-Modified-Since': 'bad date' }, 200],
    [{ 'If-Match': '"older"' }, 412],
    [{ 'If-Match': 'W/"v,1"' }, 412],
    [{ 'If-None-Match': '*' }, 304],
    [{ 'If-None-Match': 'W/"v,1"' }, 304],
    [{ 'If-Match': '"older"', 'If-None-Match': '*' }, 412],
    [{ 'If-Match': '"older", "v,1"', 'If-None-Match': '*' }, 304],
    [{ 'If-Match': '*', 'If-Unmodified-Since': past, 'If-None-Match': '*' }, 304],
    [{ 'If-Unmodified-Since': past, 'If-Modified-Since': last }, 412],
    [{ 'If-Unmodified-Since': last, 'If-None-Match': '*', 'If-Modified-Since': past }, 304],
  ];
  for (const method of ['GET', 'HEAD']) for (const [headers, expected] of cases) {
    const answer = await ask('/case.json', { method, headers }, { LIBRARY: {
      ...library.LIBRARY,
      async get(_key, { onlyIf }) {
        expect(onlyIf.has('If-Unmodified-Since')).toBe(false);
        expect(onlyIf.has('If-Modified-Since')).toBe(false);
        return onlyIf.has('If-Match') || onlyIf.has('If-None-Match') ? metadata : { ...metadata, body: new Response('file').body! };
      },
    } });
    expect(answer.status, JSON.stringify(headers)).toBe(expected);
    expect(answer.headers.get('Last-Modified')).toBe(last);
    if (expected !== 200 || method === 'HEAD') expect(answer.body).toBeNull();
  }
});

it('serves shared favorites through the same conditional file route', async () => {
  const info = { favorites: ['IEEE39/IEEE39.case.json', 'WECC240/WECC240.case.json'] };
  const env = { LIBRARY: bucket({ 'library.json': JSON.stringify(info) }) };
  const response = await ask('/library.json', {}, env);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(info);
  expect(response.headers.get('content-type')).toBe('application/json');
  const unchanged = await ask('/library.json', { headers: { 'If-None-Match': response.headers.get('etag')! } }, env);
  expect(unchanged.status).toBe(304);
});

it('is read-only, and readable from any page', async () => {
  const write = await ask('/IEEE39/IEEE39.case.json', { method: 'PUT', body: '{}' });
  expect(write.status).toBe(405);
  expect(write.headers.get('allow')).toBe('GET, HEAD');
  for (const answer of [write, await ask('/'), await ask('/IEEE39/IEEE39.case.json'), await ask('/IEEE39/missing.case.json')]) {
    expect(answer.headers.get('access-control-allow-origin')).toBe('*');
  }
});
