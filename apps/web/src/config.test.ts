import { expect, it, vi } from 'vitest';
import { siteSettings } from './config.js';
import { services } from './services.js';

const url = new URL('https://example.test/config.json');
const gridkit = { name: 'GridKit', kind: 'http', address: 'api/solvers/gridkit/' };

const defaults = { solvers: [gridkit], library: 'api/library/' };
const resolved = { library: new URL(defaults.library, url).href, solvers: [{ name: 'GridKit', kind: 'http', address: new URL(gridkit.address, url).href }] };

it('shares one request and caches its successful result', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ ...defaults, library: 'cases/' }));
  const settings = siteSettings(url, fetch);
  const first = settings();
  expect(settings()).toBe(first);
  await expect(first).resolves.toEqual({ ...resolved, library: 'https://example.test/cases/' });
  expect(settings()).toBe(first);
  expect(fetch).toHaveBeenCalledOnce();
});

it.each([
  ['HTTP 503', new Response(null, { status: 503 }), '503'],
  ['non-JSON content', new Response('<html>'), 'invalid format'],
  ['misspelled library key', Response.json({ libary: 'cases/' }), 'invalid format'],
  ['empty solver list', Response.json({ ...defaults, solvers: [] }), 'invalid format'],
  ['duplicate address', Response.json({ ...defaults, solvers: [gridkit, { ...gridkit, name: 'Other', address: './api/solvers/gridkit' }] }), 'Duplicate'],
  ['duplicate name', Response.json({ ...defaults, solvers: [gridkit, { ...gridkit, name: 'gridkit', address: 'other/' }] }), 'Duplicate'],
  ['external module', Response.json({ ...defaults, solvers: [{ name: 'A', kind: 'wasm', address: 'https://other.test/app.mjs' }] }), 'origin'],
  ['unexpected key', Response.json({ ...defaults, solvers: [{ ...gridkit, module: 'engine.mjs' }] }), 'invalid format'],
  ['unknown kind', Response.json({ ...defaults, solvers: [{ ...gridkit, kind: 'unknown' }] }), 'invalid format'],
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

it('keeps the solver and library available when deployment renderer settings are invalid', async () => {
  const load = siteSettings(url, vi.fn().mockResolvedValue(Response.json({ ...defaults, renderer: { plot: { follow: 'unknown' } } })));
  expect(await load()).toEqual({ ...resolved, rendererIssue: expect.stringContaining('renderer.plot.follow') });
});

it('loads the WASM solver with valid deployment renderer settings', async () => {
  const config = { library: 'cases/', solvers: [{ name: 'GridKit', kind: 'wasm', address: 'engine.mjs' }], renderer: { deadlineMs: 5000 } };
  const load = siteSettings(url, vi.fn().mockResolvedValue(Response.json(config)));
  await expect(load()).resolves.toEqual({ ...config, library: 'https://example.test/cases/', solvers: [{ name: 'GridKit', kind: 'wasm', address: 'https://example.test/engine.mjs' }] });
});

it.each([
  ['api/library/', 'https://example.test/viewer/api/library/'],
  ['https://data.test/grid', 'https://data.test/grid/'],
])('opens the same index and files at %s', async (library, root) => {
  const bytes = new Uint8Array([0x80]);
  const path = 'cases/IEEE/Case 1/Case 1.case.msgpack';
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ ...defaults, library }))
    .mockResolvedValueOnce(Response.json({ files: [{ path, size: bytes.length, indexSize: bytes.length }] }))
    .mockResolvedValueOnce(new Response(bytes))
    .mockResolvedValueOnce(new Response(bytes));
  vi.stubGlobal('fetch', fetch);
  try {
    const site = services(new URL('https://example.test/viewer/'));
    const opened = await site.library(new AbortController().signal);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((await opened!.list()).cases).toMatchObject([{ path, size: bytes.length * 2 + 11 }]);
    expect(await opened!.read(path)).toMatchObject({ index: { size: bytes.length }, data: { size: bytes.length } });
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
      'https://example.test/viewer/config.json', root + 'index.json', root + 'cases/IEEE/Case%201/Case%201.case.index.msgpack', root + 'cases/IEEE/Case%201/Case%201.case.msgpack',
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each(['', '   ', 1, false, {}, [], 'https://[', 'http://data.test/', 'https://user@data.test/', 'files/?x=1', 'files/#case', 'file:///cases/'])(
  'keeps solvers available when the library URL is invalid (%s)', async library => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ ...defaults, library }));
    vi.stubGlobal('fetch', fetch);
    try {
      const site = services(new URL('https://example.test/'));
      await expect(site.library(new AbortController().signal)).rejects.toMatchObject({ code: 'unsupported', message: expect.stringContaining('library') });
      await expect(site.renderer!()).resolves.toEqual({});
      expect((await site.solvers())[0]?.name).toBe('GridKit');
      expect(fetch).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

it('resolves subpaths and builds lazy choices with one settings request', async () => {
  const lab = { name: 'Lab', kind: 'http', address: 'api/solvers/lab/' };
  const fetch = vi.fn().mockResolvedValue(Response.json({ solvers: [gridkit, lab], library: null }));
  vi.stubGlobal('fetch', fetch);
  try {
    const site = services(new URL('https://example.test/viewer/'));
    const { signal } = new AbortController();
    const [library, choices, renderer] = await Promise.all([site.library(signal), site.solvers(), site.renderer!()]);
    expect([library, renderer]).toEqual([null, {}]);
    expect(choices.map(choice => choice.name)).toEqual(['GridKit', 'Lab']);
    expect(choices[0]?.address).toBe('https://example.test/viewer/api/solvers/gridkit/');
    const approval = () => {};
    expect(site.httpSolver('https://solver.test/api', approval).address).toBe('https://solver.test/api/');
    expect(() => site.httpSolver('8kfp2m5d', approval)).toThrow();
    for (const bad of ['http://solver.test/', 'https://a:b@solver.test/', 'https://solver.test/?token=x', 'file:///data', 'javascript:1'])
      expect(() => site.httpSolver(bad, approval)).toThrow();
    for (const plain of ['http://solver.test/', 'file:///data']) expect(() => site.httpSolver(plain, approval)).toThrow('Enter an HTTPS solver URL.');
    expect(() => site.httpSolver('https://a:b@solver.test/', approval)).toThrow('without credentials');
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0]![0].href).toBe('https://example.test/viewer/config.json');
  } finally {
    vi.unstubAllGlobals();
  }
});
