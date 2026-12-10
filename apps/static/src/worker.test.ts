import { expect, it, vi } from 'vitest';
import worker from './worker.ts';

const origin = 'https://web.test';
const request = (path: string, init?: RequestInit) => new Request(origin + path, init);

it.each([
  ['/api/library', '/'],
  ['/api/library/', '/'],
  ['/api/library/IEEE39/case%20file.json?download=1', '/IEEE39/case%20file.json?download=1'],
])('forwards %s through the binding', async (path, target) => {
  const upstream = new Response(null, { status: 304, headers: { ETag: '"case"' } });
  const fetch = vi.fn(async (req: Request) => {
    expect(req.url).toBe(origin + target);
    expect(req.method).toBe('HEAD');
    expect(req.headers.get('If-None-Match')).toBe('"case"');
    return upstream;
  });
  const response = await worker.fetch(request(path, { method: 'HEAD', headers: { 'If-None-Match': '"case"' } }), { LIBRARY: { fetch } });
  expect(response).toBe(upstream);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('returns the library response stream and passes through service errors', async () => {
  for (const upstream of [new Response('case'), new Response('read-only', { status: 405, headers: { Allow: 'GET, HEAD, OPTIONS' } })]) {
    const response = await worker.fetch(request('/api/library/case.json'), { LIBRARY: { fetch: async () => upstream } });
    expect(response).toBe(upstream);
  }
});

it('returns 404 for unknown API routes and asset misses without calling the library', async () => {
  const fetch = vi.fn();
  for (const path of ['/api', '/api/missing', '/api/library-other', '/assets/missing.js', '/IEEE39/']) {
    const response = await worker.fetch(request(path), { LIBRARY: { fetch } });
    expect(response.status).toBe(404);
  }
  expect(fetch).not.toHaveBeenCalled();
});

it('reports a failed binding as an uncached 503', async () => {
  using log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const env = { LIBRARY: { fetch: vi.fn().mockRejectedValue(new Error('offline')) } };
  const response = await worker.fetch(request('/api/library/'), env);
  expect(response.status).toBe(503);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect((await response.json()).code).toBe('unavailable');
  expect((await worker.fetch(request('/api/library/', { method: 'HEAD' }), env)).body).toBeNull();
  expect(log).toHaveBeenCalled();
});
