import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { openReader, type Solver } from 'solver';
import { connectService } from '../../src/http/index.js';
import { testDigest, testInfo } from '../models.js';

const id = 'a0b264c0-f46b-4a95-848b-9819460d723a';
const address = '/api/solvers/gridkit/runs/' + id;
beforeEach(() => { vi.spyOn(crypto, 'randomUUID').mockReturnValue(id); });
const root = (info = testInfo) => Response.json(info, { headers: { 'Solver-Manifest': testDigest } });

/** A study of one case: its solver file names it, and its bytes are made only if the service asks for them. */
const study = { tmax: 1, dt_monitor: .1, system_model_file: 'a.case.json' };
const files = () => [{ name: 'a.case.json', open: vi.fn(() => new Blob(['{"buses":[]}'])) }];
const missing = () => Response.json({ code: 'missing', message: 'The solver does not hold a file this run names.', files: ['a.case.json'] }, { status: 409 });
const completed = { sequence: 2, state: 'completed', rows: 10, range: [0, .9] };
/** The first range starts with the ordered column names. */
function frame(header: unknown, values = new Float64Array()) {
  const json = new TextEncoder().encode(JSON.stringify(header)), bytes = new Uint8Array(4 + json.length + values.byteLength);
  new DataView(bytes.buffer).setUint32(0, json.length, true);
  bytes.set(json, 4); bytes.set(new Uint8Array(values.buffer), 4 + json.length);
  return bytes;
}
/** A solver mounted at /api/solvers/gridkit/, answering by what is asked of it. */
function solver(answer: (path: string, init?: RequestInit) => unknown, info: typeof testInfo & { selection?: boolean } = testInfo) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(url, 'http://local');
    if (pathname === address + '/log') return new Response('Solver log');
    if (pathname === address + '/rows') {
      const first = Number(searchParams.get('from')), count = Number(searchParams.get('count'));
      const data = new Float64Array(3 * count);
      for (let i = 0; i < count; i++) {
        const row = first + i;
        data.set([row / 10, row + 5, row + 1e-12], 3 * i);
      }
      return new Response(first ? data.buffer : frame(['v', 'a'], data));
    }
    const value = pathname === '/api/solvers/gridkit/' ? root(info) : await answer(pathname, init);
    return value instanceof Response ? value : Response.json(value);
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
const opened: Solver[] = [];
async function connected(base = '/api/solvers/gridkit/') {
  const solver = await connectService({ base });
  opened.push(solver);
  return solver;
}

afterEach(() => {
  for (const solver of opened.splice(0)) solver.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('reports unavailable for missing routes and static pages', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })));
  await expect(connected('https://ui.test/workspace/api/solvers/gridkit/')).rejects.toMatchObject({ code: 'unavailable' });
  vi.stubGlobal('fetch', vi.fn(async () => new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html' } })));
  await expect(connected()).rejects.toMatchObject({ code: 'unavailable' });
});

it('reports a solver that fails instead of editing without one', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ code: 'unavailable', message: 'Starting.' }, { status: 503 })));
  await expect(connected()).rejects.toMatchObject({ code: 'unavailable', message: 'Starting.' });
});

it('finds a solver by its answer at its root', async () => {
  const fetch = solver(() => { throw new Error('Nothing else is asked.'); });
  expect((await connected('/api/solvers/gridkit')).revision).toBe(testDigest);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/solvers/gridkit/']);
});

it('selects a case once and identifies it on every state change without starting a run', async () => {
  const sent: unknown[] = [];
  const info = { ...testInfo, selection: true };
  solver((path, init) => {
    expect(init?.method).toBe('PUT');
    sent.push([path, JSON.parse(init!.body as string)]);
    return new Response(null, { status: 204 });
  }, info);
  const service = await connected();
  const point = { name: 'a.state.json', open: vi.fn(() => new Blob(['{}'])) };
  await expect(service.loadState!(point)).rejects.toMatchObject({ code: 'invalid' });
  await service.loadCase!(files()[0]!);
  await service.loadState!(point);
  await service.loadState!({ ...point, name: 'b.state.json' });
  expect(sent).toEqual([
    ['/api/solvers/gridkit/case', { system_model_file: 'a.case.json' }],
    ['/api/solvers/gridkit/state', { system_model_file: 'a.case.json', state_file: 'a.state.json' }],
    ['/api/solvers/gridkit/state', { system_model_file: 'a.case.json', state_file: 'b.state.json' }],
  ]);
  expect(point.open).not.toHaveBeenCalled();
});

it('uses the accepted recording for the next state selection', async () => {
  const states: string[] = [];
  solver((path, init) => {
    if (init?.method !== 'PUT') return completed;
    if (path === '/api/solvers/gridkit/state') states.push(JSON.parse(init.body as string).system_model_file);
    return new Response(null, { status: path === address ? 201 : 204 });
  }, { ...testInfo, selection: true });
  const service = await connected();
  await service.loadCase!(files()[0]!);
  const changed = { ...files()[0]!, name: 'other-monitors.case.json' };
  const run = service.start({ ...study, system_model_file: changed.name }, [changed]);
  await run.accepted;
  await service.loadState!({ name: 'b.state.json', open: () => new Blob(['{}']) });
  expect(states).toEqual([changed.name]);
});

it('rejects malformed state and reports a solver that cannot confirm cancellation', async () => {
  solver((path, init) => init?.method === 'PUT' && path === address ? new Response(null, { status: 201 }) : path.endsWith('/cancel') ? Response.json({ code: 'unavailable', message: 'Still going.' }, { status: 503 })
    : { sequence: 1, state: 'completed', rows: 0, range: null });
  const run = (await connected()).start(study, files());
  const observe = async () => { for await (const _update of run.updates()) { /* Drain metadata. */ } };
  await expect(observe()).rejects.toMatchObject({ code: 'protocol' });
  await expect(run.cancel()).rejects.toThrow('Still going.');
});

it('sends a solver file alone, and a file it names only where the service says it lacks it', async () => {
  const posted: unknown[] = [], put: string[] = [];
  solver(async (path, init) => {
    if (path === '/api/solvers/gridkit/files/a.case.json') { put.push(`${init!.method} ${await (init!.body as Blob).text()}`); return new Response(null, { status: 204 }); }
    if (init?.method !== 'PUT' || path !== address) return completed;
    expect(new Headers(init!.headers).get('Solver-Manifest')).toBe(testDigest);
    posted.push(JSON.parse(init!.body as string));
    return put.length ? new Response(null, { status: 201 }) : missing();
  });
  const service = await connected(), given = files(), run = service.start(study, given);
  for await (const _update of run.updates()) { /* Until it completes. */ }
  expect(posted).toEqual([study, study]);
  expect(put).toEqual(['PUT {"buses":[]}']);
  // The service holds the case now: another study of it goes up as its solver file alone.
  const next = { ...study, tmax: 2 };
  for await (const _update of service.start(next, given).updates()) { /* Until it completes. */ }
  expect(posted.at(-1)).toEqual(next);
  expect(put).toHaveLength(1);
  expect(given[0]!.open).toHaveBeenCalledOnce();
});

it('delivers terminal state to a slow observer, with its solver time, including zero', async () => {
  solver((path, init) => init?.method === 'PUT' && path === address ? new Response(null, { status: 201 }) : { ...completed, solveSeconds: 0 });
  const run = (await connected()).start(study, files()), observer = run.updates()[Symbol.asyncIterator]();
  expect((await observer.next()).value.state).toBe('preparing');
  for await (const update of run.updates()) if (update.state === 'completed') break;
  expect((await observer.next()).value).toEqual({ state: 'completed', progress: { rows: 10, range: [0, .9] }, solveSeconds: 0 });
  expect((await observer.next()).done).toBe(true);
  expect((await run.artifacts).map(artifact => 'href' in artifact && artifact.href))
    .toEqual([false, expect.stringMatching(/^blob:/)]);
});

it('shows no progress until a row is recorded', async () => {
  const statuses = [{ sequence: 1, state: 'running', rows: 0, range: null }, { sequence: 2, state: 'running', rows: 3, range: [0, .2] }, completed];
  const fetch = solver((path, init) => init?.method === 'PUT' && path === address ? new Response(null, { status: 201 }) : statuses.shift());
  const updates = [];
  for await (const update of (await connected()).start(study, files()).updates()) updates.push(update.progress);
  expect(updates.at(-3)).toBeNull();
  expect(updates.slice(-2)).toEqual([{ rows: 3, range: [0, .2] }, { rows: 10, range: [0, .9] }]);
  // Each wait resumes after the last state it heard.
  expect(fetch.mock.calls.map(([url]) => url).filter(url => url.includes('?after='))).toEqual([address + '?after=-1', address + '?after=1', address + '?after=2']);
});

it('asks again what a dropped connection or a gateway left unanswered, and follows the run to its end', async () => {
  const statuses = [() => { throw new TypeError('Failed to fetch'); }, () => new Response(null, { status: 502 }),
    () => ({ sequence: 1, state: 'running', rows: 3, range: [0, .2] }), () => new Response(null, { status: 504 }), () => completed];
  const fetch = solver((path, init) => init?.method === 'PUT' && path === address ? new Response(null, { status: 201 }) : statuses.shift()!());
  const states = [];
  for await (const update of (await connected()).start(study, files()).updates()) states.push(update.state);
  expect(states.slice(-2)).toEqual(['running', 'completed']);
  // A lost poll is retried from the last sequence it saw.
  expect(fetch.mock.calls.map(([url]) => url).filter(url => url.includes('?after=')))
    .toEqual([address + '?after=-1', address + '?after=-1', address + '?after=-1', address + '?after=1', address + '?after=1']);
});

it('tells what the service itself answers at once, and never sends a solver file twice for one answer', async () => {
  const fetch = solver((path, init) => init?.method === 'PUT' && path === address ? Response.json({ code: 'busy', message: 'A simulation is already active.' }, { status: 409 })
    : Response.json({ code: 'expired', message: 'This simulation has expired.' }, { status: 410 }));
  const run = (await connected()).start(study, files());
  const observe = async () => { for await (const _update of run.updates()) { /* Until it fails. */ } };
  await expect(observe()).rejects.toMatchObject({ code: 'busy' });
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/solvers/gridkit/', address]);
});

it('discovers the engine and indexes its model metadata with a single request', async () => {
  const fetch = vi.fn(async () => root());
  vi.stubGlobal('fetch', fetch);
  const solver = await connected();
  expect(solver.engine).toEqual(testInfo.engine);
  expect([...solver.formats.get('gridkit')!.models]).toEqual(testInfo.formats.gridkit.models);
  expect(solver.revision).toBe(testDigest);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('rejects missing digest and malformed metadata at discovery', async () => {
  for (const response of [
    Response.json(testInfo),
    Response.json({ engine: testInfo.engine }, { headers: { 'Solver-Manifest': testDigest } }),
    Response.json({ ...testInfo, formats: { gridkit: { ...testInfo.formats.gridkit, models: Array(2).fill(testInfo.formats.gridkit.models[0]) } } }, { headers: { 'Solver-Manifest': testDigest } }),
    Response.json({ ...testInfo, engine: {} }, { headers: { 'Solver-Manifest': testDigest } }),
  ]) {
    vi.stubGlobal('fetch', vi.fn(async () => response));
    await expect(connected()).rejects.toMatchObject({ code: 'protocol' });
  }
});

it('reports a manifest change before uploading files or retrying the run', async () => {
  const fetch = solver(() => Response.json({ code: 'schema_changed', message: 'Reconnect to the solver.' }, { status: 409 }));
  const service = await connected(), given = files(), run = service.start(study, given);
  const observe = async () => { for await (const _update of run.updates()) { /* Until rejected. */ } };
  await expect(observe()).rejects.toMatchObject({ code: 'schema_changed' });
  expect(given[0]!.open).not.toHaveBeenCalled();
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/solvers/gridkit/', address]);
});

it('abandons an upload before a run exists', async () => {
  const fetch = solver((path, init) => path === address ? missing() : new Promise<Response>((_, reject) =>
    init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason))));
  const run = (await connected()).start(study, files());
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
  await run.cancel();
  const states = [];
  for await (const update of run.updates()) states.push(update.state);
  expect(states.at(-1)).toBe('cancelled');
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('waits for a dispatched start and confirms cancellation at its address', async () => {
  let accept!: (response: Response) => void, confirm!: (response: Response) => void;
  const started = new Promise<Response>(resolve => { accept = resolve; });
  const stopped = new Promise<Response>(resolve => { confirm = resolve; });
  const fetch = solver((path, init) => init?.method === 'PUT' ? started : path.endsWith('/cancel') ? stopped :
    stopped.then(() => ({sequence: 2, state: 'cancelled', rows: 0, range: null})));
  const run = (await connected()).start(study, files());
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  let ended = false;
  const cancellation = run.cancel().then(() => { ended = true; });
  accept(new Response(null, {status: 201}));
  await vi.waitFor(() => expect(fetch.mock.calls.some(([url]) => url === address + '/cancel')).toBe(true));
  expect(ended).toBe(false);
  confirm(new Response(null, {status: 204}));
  await cancellation;
});

it('stops a run through its address once it is accepted', async () => {
  let cancelled = false;
  const fetch = solver((path, init) => {
    if (init?.method === 'PUT' && path === address) return new Response(null, { status: 201 });
    if (path.endsWith('/cancel')) { cancelled = true; return new Response(null, { status: 204 }); }
    if (cancelled) return { sequence: 2, state: 'cancelled', rows: 4, range: [0, .3] };
    // A long-poll answers when something changes, never at once with what was already heard.
    return new Promise<Response>(resolve => setTimeout(() => resolve(Response.json({ sequence: 1, state: 'running', rows: 4, range: [0, .3] })), 5));
  });
  const run = (await connected()).start(study, files());
  for await (const update of run.updates()) if (update.state === 'running') break;
  await run.cancel();
  expect(fetch.mock.calls.map(([url]) => url)).toContain(address + '/cancel');
  let last;
  for await (const update of run.updates()) last = update;
  expect(last).toEqual({ state: 'cancelled', progress: { rows: 4, range: [0, .3] } });
});

it('keeps all channels, time queries and CSV available locally after the solver disappears', async () => {
  const statuses = [{ sequence: 1, state: 'running', rows: 3, range: [0, .2] }, { ...completed, solveSeconds: 0.125 }];
  const fetch = solver((_, init) => init?.method === 'PUT' ? new Response(null, { status: 201 }) : statuses.shift());
  const run = (await connected()).start(study, files());
  let last;
  for await (const update of run.updates()) last = update;
  expect(last).toMatchObject({ state: 'completed', solveSeconds: 0.125 });
  expect(fetch.mock.calls.map(([url]) => url).filter(url => url.includes('/rows?')))
    .toEqual([address + '/rows?from=0&count=3', address + '/rows?from=3&count=7']);
  fetch.mockClear().mockRejectedValue(new Error('Solver offline'));
  const reader = openReader(await run.results());
  const { samples } = await reader.rows({ columns: ['v'], from: 5, count: 2, wait: true, maxBytes: 64 });
  expect({ first: samples.first, times: [...samples.times], values: [...samples.values] }).toEqual({ first: 5, times: [.5, .6], values: [10, 11] });
  for (const at of [NaN, Infinity]) await expect(reader.rows({ columns: ['v'], at, maxBytes: 64 })).rejects.toMatchObject({ code: 'invalid' });
  const other = await reader.rows({ columns: ['a', 'v'], at: .55, count: 1, maxBytes: 64 });
  expect([...other.samples.values]).toEqual([5 + 1e-12, 10]);
  reader.close();
  const artifacts = await run.artifacts;
  const log = artifacts.find(item => item.name === 'log')!;
  expect('href' in log && log.href.startsWith('blob:')).toBe(true);
  const csv = artifacts.find(item => item.name === 'results')!;
  if (!('write' in csv)) throw new Error('Expected a local CSV');
  let text = '';
  await csv.write(new WritableStream({ write: chunk => { text += new TextDecoder().decode(chunk); } }));
  expect(text.split('\n')).toHaveLength(12);
  expect(text.startsWith('t,v,a\n')).toBe(true);
  expect(fetch).not.toHaveBeenCalled();
});

it('cancels the known run if the service accepted it but its receipt was lost', async () => {
  const fetch = solver((path, init) => {
    if (init?.method === 'PUT') throw new TypeError('Connection lost');
    if (path === address + '/cancel') return new Response(null, { status: 204 });
    throw new Error(path);
  });
  const run = (await connected()).start(study, files());
  await expect(async () => { for await (const _ of run.updates()) { /* Drain updates. */ } }).rejects.toThrow('Connection lost');
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/solvers/gridkit/', address, address + '/cancel']);
});
