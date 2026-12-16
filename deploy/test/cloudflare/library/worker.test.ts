import { expect, it, vi } from 'vitest';
import worker from '../../../cloudflare/library/worker.ts';

function environment() {
  return {
    LIBRARY: {
      get: vi.fn(async (key: string, { onlyIf }: { onlyIf: Headers }) => {
        const body = key === 'index.json' ? JSON.stringify({ files: [{ path: 'cases/A/A.case.json', size: 2 }] }) : '{}';
        if (key !== 'cases/case file/case file.case.json' && key !== 'index.json') return null;
        const file = { httpEtag: '"tag"', size: body.length, uploaded: new Date(0) };
        return onlyIf.get('If-None-Match') === file.httpEtag ? file : { ...file, body: new Response(body).body! };
      }),
      head: vi.fn(async () => null),
    },
  };
}

const request = (path: string, init?: RequestInit) => new Request('https://gridkit.test' + path, init);

it('lists the public inventory', async () => {
  const response = await worker.fetch(request('/index.json'), environment());
  expect(await response.json()).toEqual({ files: [{ path: 'cases/A/A.case.json', size: 2 }] });
  expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
});

it('serves conditional reads and HEAD', async () => {
  const env = environment();
  const file = '/cases/case%20file/case%20file.case.json?download';
  const get = await worker.fetch(request(file), env);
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
  expect(head.body).toBeNull();
  for (const [path, status] of [['/index.json', 200], ['/missing', 404], ['/health', 204]] as const) {
    const response = await worker.fetch(request(path, { method: 'HEAD' }), env);
    expect(response.status).toBe(status);
    expect(response.body).toBeNull();
  }
});

it('permits public preflights and exposes validators and errors to portable builds', async () => {
  const env = environment();
  const preflight = await worker.fetch(request('/IEEE39/', { method: 'OPTIONS', headers: {
    Origin: 'https://portable.test', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'If-None-Match, Range',
  } }), env);
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get('Access-Control-Allow-Methods')).toBe('GET, HEAD, OPTIONS');
  expect(preflight.headers.get('Access-Control-Allow-Headers')).toContain('If-None-Match');
  expect(preflight.headers.get('Access-Control-Allow-Headers')).toContain('Range');
  const write = await worker.fetch(request('/IEEE39/', { method: 'PUT', body: '{}' }), env);
  expect(write.status).toBe(405);
  expect(write.headers.get('Allow')).toBe('GET, HEAD, OPTIONS');
  expect(env.LIBRARY.get).not.toHaveBeenCalled();
  const file = await worker.fetch(request('/cases/case%20file/case%20file.case.json'), env);
  expect(file.headers.get('Access-Control-Expose-Headers')).toBe('ETag, Content-Range');
  const missing = await worker.fetch(request('/missing'), env);
  for (const response of [preflight, file, write, missing]) expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
});

it('returns an uncached service error when R2 is unavailable', async () => {
  const env = environment();
  env.LIBRARY.get.mockRejectedValue(new Error('offline'));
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
