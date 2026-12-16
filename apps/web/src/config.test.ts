import { expect, it, vi } from 'vitest';
import { siteSettings } from './config.js';
import { services } from './services.js';

const url = new URL('https://example.test/config.json');
const defaults = { solver: { kind: 'service', base: 'api/solver/' }, library: 'api/library/' };

it('shares one request and caches its successful result', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ ...defaults, library: 'cases/' }));
  const settings = siteSettings(url, fetch);
  const first = settings();
  expect(settings()).toBe(first);
  await expect(first).resolves.toEqual({ ...defaults, library: 'cases/' });
  expect(settings()).toBe(first);
  expect(fetch).toHaveBeenCalledOnce();
});

it.each([
  ['HTTP 503', new Response(null, { status: 503 }), '503'],
  ['non-JSON content', new Response('<html>'), 'invalid format'],
  ['misspelled library key', Response.json({ libary: 'cases/' }), 'invalid format'],
  ['external solver address', Response.json({ ...defaults, solver: { kind: 'service', base: 'https://solver.test/' } }), 'origin'],
  ['unknown WASM solver key', Response.json({ ...defaults, solver: { kind: 'gridkit-wasm', module: 'engine.mjs', base: '/' } }), 'invalid format'],
  ['unknown solver kind', Response.json({ ...defaults, solver: { kind: 'unknown' } }), 'invalid format'],
] as const)('retries after %s', async (_reason, response, error) => {
  const settings = siteSettings(url, vi.fn().mockResolvedValueOnce(response).mockResolvedValueOnce(Response.json(defaults)));
  await expect(settings()).rejects.toThrow(error);
  await expect(settings()).resolves.toEqual(defaults);
});

it('aborts a stalled request at the deadline', async () => {
  vi.useFakeTimers();
  try {
    const settings = siteSettings(url, (_url, options) => new Promise((_resolve, reject) =>
      options?.signal?.addEventListener('abort', reject)), 50);
    const failed = expect(settings()).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(50);
    await failed;
  } finally {
    vi.useRealTimers();
  }
});

it('keeps the solver and library available when deployment renderer settings are invalid', async () => {
  const load = siteSettings(url, vi.fn().mockResolvedValue(Response.json({ ...defaults, renderer: { plot: { follow: 'unknown' } } })));
  expect(await load()).toEqual({ ...defaults, rendererIssue: expect.stringContaining('renderer.plot.follow') });
});

it('loads the WASM solver with valid deployment renderer settings', async () => {
  const config = { library: 'cases/', solver: { kind: 'gridkit-wasm', module: 'engine.mjs' }, renderer: { deadlineMs: 5000 } };
  const load = siteSettings(url, vi.fn().mockResolvedValue(Response.json(config)));
  await expect(load()).resolves.toEqual(config);
});

it('shares one config request and starts no connections for a standalone viewer', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ library: null, solver: null }));
  vi.stubGlobal('fetch', fetch);
  try {
    const site = services(new URL('https://example.test/viewer/'));
    const { signal } = new AbortController();
    expect(await Promise.all([site.library(signal), site.solver(signal), site.renderer!()])).toEqual([null, null, {}]);
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0]![0].href).toBe('https://example.test/viewer/config.json');
  } finally {
    vi.unstubAllGlobals();
  }
});
