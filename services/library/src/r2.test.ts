import { expect, it } from 'vitest';
import { readLibrary, type Bucket } from './r2.ts';

const uploaded = new Date('2026-11-01T00:00:00Z');
/** An R2 bucket holding `files`, answering as R2 does: a page at a time, no body where a precondition fails, and a range's bytes. */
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
    async get(key, { onlyIf, range: headers }) {
      if (!(key in files)) return null;
      const text = files[key]!, file = { httpEtag: etag(key), uploaded, size: text.length };
      if (onlyIf.get('if-none-match') === file.httpEtag) return file;
      const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(headers?.get('range') ?? '') ?? [];
      if (from === undefined) return { ...file, body: new Response(text).body! };
      const range = from ? { offset: Number(from), ...to && { length: Number(to) - Number(from) + 1 } } : { suffix: Number(to) };
      if ('offset' in range && range.offset >= text.length) throw new Error('get: The requested range is not satisfiable (10039)');
      const start = 'offset' in range ? range.offset : text.length - range.suffix;
      // workerd exposes the suffix accessor even on an offset/length range.
      if ('offset' in range) Object.defineProperty(range, 'suffix', { get: () => undefined });
      return { ...file, range, body: new Response(text.slice(start, 'length' in range ? start + range.length : undefined)).body! };
    },
    async head(key) { return key in files ? { size: files[key]!.length } : null; },
  };
}
const library = bucket({ 'IEEE39/IEEE39.case.json': '{"a":1}', 'IEEE39/states/IEEE39.state.json': '{}', 'IEEE39/partitions/cut.partition.json': '{}', 'WECC240/WECC240.case.json': '{}', '.hidden': 'x' });
const ask = (path: string, headers?: HeadersInit, source = library) => readLibrary(path, new Headers(headers), source);

it("lists each folder as the library image's file server lists one, across pages", async () => {
  expect(await (await ask('/')).json()).toEqual([
    { name: 'IEEE39/', size: 0, is_dir: true },
    { name: 'WECC240/', size: 0, is_dir: true },
  ]);
  expect((await (await ask('/IEEE39/')).json() as { name: string }[]).sort((a, b) => a.name.localeCompare(b.name))).toEqual([
    { name: 'IEEE39.case.json', size: 7, mod_time: uploaded.toISOString(), is_dir: false },
    { name: 'partitions/', size: 0, is_dir: true },
    { name: 'states/', size: 0, is_dir: true },
  ]);
  expect(await (await ask('/IEEE39/partitions/')).json()).toEqual([
    { name: 'cut.partition.json', size: 2, mod_time: uploaded.toISOString(), is_dir: false },
  ]);
  expect(await (await ask('/IEEE39/states/')).json()).toEqual([
    { name: 'IEEE39.state.json', size: 2, mod_time: uploaded.toISOString(), is_dir: false },
  ]);
  expect((await (await ask('/WECC240/')).json() as { name: string }[]).map(entry => entry.name)).toEqual(['WECC240.case.json']);
  expect((await ask('/WECC240/partitions/')).status).toBe(404);
  expect((await ask('/WECC240/states/')).status).toBe(404);
  expect((await ask('/missing/partitions/')).status).toBe(404);
  expect((await ask('/missing/')).status).toBe(404);
});

it('serves a file with its validator, and not again while it is unchanged', async () => {
  const file = await ask('/IEEE39/IEEE39.case.json');
  expect(file.headers.get('content-type')).toBe('application/json');
  expect(file.headers.get('cache-control')).toBe('no-cache');
  expect(await file.text()).toBe('{"a":1}');
  const unchanged = await ask('/IEEE39/IEEE39.case.json', { 'If-None-Match': file.headers.get('etag')! });
  expect(unchanged.status).toBe(304);
  expect(unchanged.body).toBeNull();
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
  for (const [headers, expected] of cases) {
    const answer = await ask('/case.json', headers, {
      ...library,
      async get(_key, { onlyIf }) {
        expect(onlyIf.has('If-Unmodified-Since')).toBe(false);
        expect(onlyIf.has('If-Modified-Since')).toBe(false);
        return onlyIf.has('If-Match') || onlyIf.has('If-None-Match') ? metadata : { ...metadata, body: new Response('file').body! };
      },
    });
    expect(answer.status, JSON.stringify(headers)).toBe(expected);
    expect(answer.headers.get('Last-Modified')).toBe(last);
    if (expected !== 200) expect(answer.body).toBeNull();
  }
});

it('serves shared favorites through the same conditional file route', async () => {
  const info = { favorites: ['IEEE39/IEEE39.case.json', 'WECC240/WECC240.case.json'] };
  const source = bucket({ 'library.json': JSON.stringify(info) });
  const response = await ask('/library.json', {}, source);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(info);
  expect(response.headers.get('content-type')).toBe('application/json');
  const unchanged = await ask('/library.json', { 'If-None-Match': response.headers.get('etag')! }, source);
  expect(unchanged.status).toBe(304);
});

it('serves the bytes a range names, as PMTiles readers ask for them', async () => {
  const source = bucket({ 'geography/regions.pmtiles': '0123456789' });
  const read = (range: string, headers?: Record<string, string>) => ask('/geography/regions.pmtiles', { Range: range, ...headers }, source);
  const part = await read('bytes=2-5');
  expect(part.status).toBe(206);
  expect(await part.text()).toBe('2345');
  expect(part.headers.get('content-range')).toBe('bytes 2-5/10');
  expect(part.headers.get('content-length')).toBe('4');
  expect(part.headers.get('accept-ranges')).toBe('bytes');
  expect(part.headers.get('content-type')).toBe('application/vnd.pmtiles');
  expect(await (await read('bytes=7-')).text()).toBe('789');
  expect((await read('bytes=-3')).headers.get('content-range')).toBe('bytes 7-9/10');
  // A valid range can span the whole archive, including when the reader asks beyond its end.
  expect((await read('bytes=8-20')).headers.get('content-range')).toBe('bytes 8-9/10');
  expect((await read('bytes=0-')).headers.get('content-range')).toBe('bytes 0-9/10');
  // A conditional range read takes the whole file, and a range past the end is unsatisfiable.
  const whole = await read('bytes=2-5', { 'If-Range': '"geography/regions.pmtiles"' });
  expect([whole.status, await whole.text()]).toEqual([200, '0123456789']);
  const past = await read('bytes=10-');
  expect([past.status, past.headers.get('content-range')]).toEqual([416, 'bytes */10']);
});

it('rejects malformed URL escapes', async () => {
  expect((await ask('/bad%')).status).toBe(400);
});
