import { hash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import type { Bucket } from '../../../cloudflare/library/r2.ts';
import deployment from '../../../cloudflare/library/wrangler.json' with { type: 'json' };
import { candidateName, catalog, publicPaths, reviewed } from '../../../cloudflare/library/catalog.ts';
import { verifyLibrary } from '../../../cloudflare/library/verify.ts';
import worker from '../../../cloudflare/library/worker.ts';

afterEach(() => vi.unstubAllGlobals());

const uploaded = new Date('2026-11-01T00:00:00Z');
function bucket(files: Record<string, string>): Bucket {
  const metadata = (key: string) => ({ httpEtag: `"${key}"`, uploaded, size: files[key]!.length });
  return {
    async get(key, { onlyIf }) {
      if (!(key in files)) return null;
      const text = files[key]!, file = metadata(key);
      if (onlyIf.get('if-none-match') === file.httpEtag) return file;
      return { ...file, body: new Response(text).body! };
    },
    async head(key) { return key in files ? metadata(key) : null; },
  };
}
const base = new URL('https://library.test/');
const path = Object.keys(catalog).find(name => name.endsWith('.case.json'))!;
const inventory = { files: [{ path, size: 2 }] };
const files = { 'index.json': JSON.stringify(inventory), [path]: '{}' };
const library = bucket(files);
const request = (path: string, init?: RequestInit) => new Request(new URL(path, base), init);
const ask = (path: string, headers?: HeadersInit, source = library) =>
  worker.fetch(request(path, { headers: new Headers(headers) }), { LIBRARY: source });

it('serves only public inputs and the inventory', async () => {
  const index = await ask('/index.json');
  expect(await index.json()).toEqual(inventory);
  expect(index.headers.get('Access-Control-Allow-Origin')).toBe('*');
  expect((await ask('/library.yml')).status).toBe(404);
  const extra = 'cases/Extra/Extra.case.json';
  expect((await ask('/' + extra, {}, bucket({ [extra]: '{}' }))).status).toBe(404);
  expect((await ask('/bad%')).status).toBe(400);
  const missing = await ask('/missing');
  expect(missing.status).toBe(404);
  expect(await missing.json()).toMatchObject({ code: 'missing' });
});

it('serves conditional reads and HEAD', async () => {
  const env = { LIBRARY: bucket(files) };
  const file = '/' + path.replace('cases', '%63ases') + '?download';
  const read = vi.spyOn(env.LIBRARY, 'get');
  const get = await worker.fetch(request(file), env);
  expect(get.headers.get('content-type')).toBe('application/json');
  expect(get.headers.get('cache-control')).toBe('no-cache');
  expect(await get.text()).toBe('{}');
  const tag = get.headers.get('ETag')!;
  for (const method of ['GET', 'HEAD']) {
    const cached = await worker.fetch(request(file, { method, headers: { 'If-None-Match': tag } }), env);
    expect(cached.status).toBe(304);
    expect(cached.body).toBeNull();
    expect(cached.headers.get('ETag')).toBe(tag);
  }
  const head = await worker.fetch(request(file, { method: 'HEAD' }), env);
  expect(head.headers.get('ETag')).toBe(tag);
  expect(head.headers.get('Content-Length')).toBe('2');
  expect(read).toHaveBeenCalledTimes(2);
  expect(head.body).toBeNull();
  for (const [path, status] of [['/index.json', 200], ['/missing', 404], ['/health', 204]] as const) {
    const response = await worker.fetch(request(path, { method: 'HEAD' }), env);
    expect(response.status).toBe(status);
    expect(response.body).toBeNull();
  }
});

it('permits public preflights and exposes validators and errors to portable builds', async () => {
  const env = { LIBRARY: bucket(files) };
  const preflight = await worker.fetch(request('/IEEE39/', { method: 'OPTIONS', headers: {
    Origin: 'https://portable.test', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'If-None-Match',
  } }), env);
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get('Access-Control-Allow-Methods')).toBe('GET, HEAD, OPTIONS');
  expect(preflight.headers.get('Access-Control-Allow-Headers')).toContain('If-None-Match');
  const write = await worker.fetch(request('/IEEE39/', { method: 'PUT', body: '{}' }), env);
  expect(write.status).toBe(405);
  expect(write.headers.get('Allow')).toBe('GET, HEAD, OPTIONS');
  const file = await worker.fetch(request('/' + path), env);
  expect(file.headers.get('Access-Control-Expose-Headers')).toBe('ETag');
  const missing = await worker.fetch(request('/missing'), env);
  for (const response of [preflight, file, write, missing]) expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
});

it('returns an uncached service error when R2 is unavailable', async () => {
  const env = { LIBRARY: bucket(files) };
  vi.spyOn(env.LIBRARY, 'get').mockRejectedValue(new Error('offline'));
  vi.spyOn(env.LIBRARY, 'head').mockRejectedValue(new Error('offline'));
  using log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const response = await worker.fetch(request('/index.json'), env);
  expect(response.status).toBe(503);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect((await response.json()).code).toBe('unavailable');
  const head = await worker.fetch(request('/index.json', { method: 'HEAD' }), env);
  expect(head.status).toBe(503);
  expect(head.body).toBeNull();
  expect(head.headers.get('Access-Control-Allow-Origin')).toBe('*');
  expect(log).toHaveBeenCalled();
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
    const answer = await ask(path, headers, {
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

it('verifies complete case contents through the Worker', async () => {
  const data = { ...files };
  const env = { LIBRARY: bucket(data) };
  vi.stubGlobal('fetch', (url: URL, init: RequestInit) => worker.fetch(new Request(url, init), env));
  const digests = { [path]: hash('sha256', data[path]!), 'index.json': hash('sha256', data['index.json']!) };
  expect(await verifyLibrary(base)).toBe(1);
  expect(await verifyLibrary(base, digests)).toBe(1);
  data[path] = '[]';
  await expect(verifyLibrary(base, digests)).rejects.toThrow('Unexpected library content');
  data['index.json'] += ' ';
  await expect(verifyLibrary(base, digests)).rejects.toThrow('Unexpected library index');
});

it('requires every configured case', () => {
  expect(() => publicPaths({ files: [] })).toThrow('contain a case');
  expect(() => publicPaths({ ...inventory, cases: { favorites: ['B'] } })).toThrow('Missing configured case B');
  expect(() => publicPaths({ ...inventory, cases: { collections: { Study: ['C'] } } })).toThrow('Missing configured case C');
});

it('binds the Worker to the reviewed library', async () => {
  const { checksums } = await reviewed();
  expect(deployment.r2_buckets).toEqual([{ binding: 'LIBRARY', bucket_name: candidateName(checksums) }]);
});

it('isolates added or changed files in a separate bucket', () => {
  const files = { [path]: hash('sha256', 'case') };
  const bucket = candidateName(files);
  expect(candidateName({ ...files, 'index.json': hash('sha256', 'index') })).not.toBe(bucket);
  expect(candidateName({ [path]: hash('sha256', 'changed') })).not.toBe(bucket);
});
