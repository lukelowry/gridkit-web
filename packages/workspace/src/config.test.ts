import { expect, it, vi } from 'vitest';
import { siteSettings } from './config.js';

const url = new URL('https://example.test/config.json');
const defaults = { solver: { kind: 'service' }, library: 'api/library/' };

it('shares one request and caches its successful result', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ library: 'cases/' }));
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
  ['external solver address', Response.json({ solver: { kind: 'service', base: 'https://solver.test/' } }), 'invalid format'],
  ['unknown WASM solver key', Response.json({ solver: { kind: 'gridkit-wasm', module: 'engine.mjs', base: '/' } }), 'invalid format'],
  ['unknown solver kind', Response.json({ solver: { kind: 'unknown' } }), 'invalid format'],
] as const)('retries after %s', async (_reason, response, error) => {
  const settings = siteSettings(url, vi.fn().mockResolvedValueOnce(response).mockResolvedValueOnce(Response.json({})));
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
  const load = siteSettings(url, vi.fn().mockResolvedValue(Response.json({ renderer: { plot: { follow: 'unknown' } } })));
  expect(await load()).toEqual({ ...defaults, rendererIssue: expect.stringContaining('renderer.plot.follow') });
});

it('loads the WASM solver with valid deployment renderer settings', async () => {
  const config = { library: 'cases/', solver: { kind: 'gridkit-wasm', module: 'engine.mjs' }, renderer: { deadlineMs: 5000 } };
  const load = siteSettings(url, vi.fn().mockResolvedValue(Response.json(config)));
  await expect(load()).resolves.toEqual(config);
});
