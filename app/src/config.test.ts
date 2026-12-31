import { expect, it, vi } from 'vitest';
import { siteSettings } from './config.js';
import { services } from './services.js';
import shipped from '../public/config.json';

const url = new URL('https://example.test/config.json');

const defaults = { library: 'api/library/' };
const resolved = { library: new URL(defaults.library, url).href };

it('ships settings the app can load', async () => {
  await expect(siteSettings(url, async () => Response.json(shipped))()).resolves.toEqual(shipped);
});

it('shares one request and caches its successful result', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ library: 'cases/' }));
  const settings = siteSettings(url, fetch);
  const first = settings();
  expect(settings()).toBe(first);
  await expect(first).resolves.toEqual({ library: 'https://example.test/cases/' });
  expect(settings()).toBe(first);
  expect(fetch).toHaveBeenCalledOnce();
});

it.each([
  ['HTTP 503', new Response(null, { status: 503 }), '503'],
  ['non-JSON content', new Response('<html>'), 'invalid format'],
  ['misspelled library key', Response.json({ libary: 'cases/' }), 'invalid format'],
  ['unexpected key', Response.json({ ...defaults, engine: 'engine.mjs' }), 'invalid format'],
] as const)('retries after %s', async (_reason, response, error) => {
  const settings = siteSettings(url, vi.fn().mockResolvedValueOnce(response).mockResolvedValueOnce(Response.json(defaults)));
  await expect(settings()).rejects.toThrow(error);
  await expect(settings()).resolves.toEqual(resolved);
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

it('keeps the library available when deployment renderer settings are invalid', async () => {
  const load = siteSettings(url, vi.fn().mockResolvedValue(Response.json({ ...defaults, renderer: { plot: { follow: 'unknown' } } })));
  expect(await load()).toEqual({ ...resolved, rendererIssue: expect.stringContaining('renderer.plot.follow') });
});

it('loads the library with valid deployment renderer settings', async () => {
  const config = { library: 'cases/', renderer: { deadlineMs: 5000 } };
  const load = siteSettings(url, vi.fn().mockResolvedValue(Response.json(config)));
  await expect(load()).resolves.toEqual({ ...config, library: 'https://example.test/cases/' });
});

it.each([
  ['api/library/', 'https://example.test/viewer/api/library/'],
  ['https://data.test/grid', 'https://data.test/grid/'],
])('opens the same index and files at %s', async (library, root) => {
  const bytes = new Uint8Array([0x80]);
  const path = 'cases/IEEE/Case 1/Case 1.case.msgpack';
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ library }))
    .mockResolvedValueOnce(Response.json({ files: [{ path, size: bytes.length }] }))
    .mockResolvedValueOnce(new Response(bytes));
  vi.stubGlobal('fetch', fetch);
  try {
    const site = services(new URL('https://example.test/viewer/'));
    const opened = await site.library(new AbortController().signal);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [entry] = (await opened!.list()).cases;
    expect(entry).toMatchObject({ name: 'Case 1.case.msgpack', size: bytes.length });
    expect(await entry!.open()).toMatchObject({ name: 'Case 1.case.msgpack', size: bytes.length });
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
      'https://example.test/viewer/config.json', root + 'index.json', root + 'cases/IEEE/Case%201/Case%201.case.msgpack',
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each(['', '   ', 1, false, {}, [], 'https://[', 'http://data.test/', 'https://user@data.test/', 'files/?x=1', 'files/#case', 'file:///cases/'])(
  'keeps rendering available when the library URL is invalid (%s)', async library => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ library }));
    vi.stubGlobal('fetch', fetch);
    try {
      const site = services(new URL('https://example.test/'));
      await expect(site.library(new AbortController().signal)).rejects.toMatchObject({ code: 'unsupported', message: expect.stringContaining('library') });
      await expect(site.renderer()).resolves.toEqual({});
      expect(fetch).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

it('resolves subpaths and shares one settings request', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ library: null }));
  vi.stubGlobal('fetch', fetch);
  try {
    const site = services(new URL('https://example.test/viewer/'));
    const { signal } = new AbortController();
    const [library, renderer] = await Promise.all([site.library(signal), site.renderer()]);
    expect([library, renderer]).toEqual([null, {}]);
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0]![0].href).toBe('https://example.test/viewer/config.json');
  } finally {
    vi.unstubAllGlobals();
  }
});
