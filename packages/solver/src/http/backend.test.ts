import { gzipSync } from 'node:zlib';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { encode } from '@msgpack/msgpack';
import { emptyCase } from '../../../formats/test/inputs.js';
import { openSolver, openReader, type Solver } from 'solver';
import { testDigest, testInfo } from '../../test/solver.js';

const id = 'a0b264c0-f46b-4a95-848b-9819460d723a';
const address = '/api/solvers/gridkit/runs/' + id;
beforeEach(() => { vi.spyOn(crypto, 'randomUUID').mockReturnValue(id); });
const root = (info = testInfo) => Response.json(info, { headers: { 'Solver-Manifest': testDigest } });

/** A study of one case: its solver file names it, and its bytes are made only if the service asks for them. */
const study = { tmax: 1, dt_monitor: .1, system_model_file: 'a.case.msgpack' };
const packed = encode(emptyCase());
const files = () => [{ name: 'a.case.msgpack', open: vi.fn(() => new Blob([packed], { type: 'application/msgpack' })) }];
const missing = () => Response.json({ code: 'missing', message: 'The solver does not hold a file this run names.', files: ['a.case.msgpack'] }, { status: 409 });
const completed = { state: 'completed', rows: 10, range: [0, .9] };
/** The first range starts with the ordered column names. */
function frame(header: unknown, values = new Float64Array()) {
  const json = new TextEncoder().encode(JSON.stringify(header)), bytes = new Uint8Array(4 + json.length + values.byteLength);
  new DataView(bytes.buffer).setUint32(0, json.length, true);
  bytes.set(json, 4); bytes.set(new Uint8Array(values.buffer), 4 + json.length);
  return new Response(new Uint8Array(gzipSync(bytes)), { headers: { 'Content-Type': 'application/gzip' } });
}
/** A solver mounted at /api/solvers/gridkit/, answering by what is asked of it. */
function solver(answer: (path: string, init?: RequestInit) => unknown) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(url, 'http://local');
    if (pathname.endsWith('/log')) return new Response('Solver log');
    if (pathname === '/api/solvers/gridkit/') return root(testInfo);
    const value = await answer(pathname, init);
    if (value instanceof Response) return value;
    const first = Number(searchParams.get('from')), status = value as typeof completed;
    const count = status.rows - first;
    const data = new Float64Array(3 * count);
    for (let i = 0; i < count; i++) {
      const row = first + i;
      data.set([row / 10, row + 5, row + 1e-12], 3 * i);
    }
    return frame({ ...status, first, count, ...!first && count > 0 && { columns: ['v', 'a'] } }, data);
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
const opened: Solver[] = [];
async function connected(base = '/api/solvers/gridkit/') {
  const solver = await openSolver({ kind: 'http', address: base });
  opened.push(solver);
  return solver;
}

afterEach(() => {
  for (const solver of opened.splice(0)) solver.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('rejects a successful HTML response immediately without retrying a recording', async () => {
  const fetch = solver((_, init) => init?.method === 'PUT' ? new Response(null, { status: 201 })
    : new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } }));
  const run = (await connected()).start(study, files());
  await expect(run.artifacts).rejects.toMatchObject({ code: 'protocol' });
  expect(fetch.mock.calls.filter(([url]) => url.includes('?from='))).toHaveLength(1);
});

it('reports unavailable for missing routes and static pages', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })));
  await expect(connected('https://ui.test/workspace/api/solvers/gridkit/')).rejects.toMatchObject({ code: 'unavailable' });
  vi.stubGlobal('fetch', vi.fn(async () => new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html' } })));
  await expect(connected()).rejects.toMatchObject({ code: 'unavailable' });
});

it('preserves the relay explanation when a session no longer exists', async () => {
  const error = { code: 'session_ended', message: 'Start gconnect again.' };
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(error, { status: 404 })));
  await expect(connected()).rejects.toMatchObject(error);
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

it('rejects malformed state and reports a solver that cannot confirm cancellation', async () => {
  solver((path, init) => init?.method === 'PUT' && path === address ? new Response(null, { status: 201 }) : path.endsWith('/cancel') ? Response.json({ code: 'unavailable', message: 'Still going.' }, { status: 503 })
    : { state: 'completed', rows: 0, range: null });
  const run = (await connected()).start(study, files());
  const observe = async () => { for await (const _update of run.updates()) { /* Drain metadata. */ } };
  await expect(observe()).rejects.toMatchObject({ code: 'protocol' });
  await expect(run.cancel()).rejects.toThrow('Still going.');
});

it('sends a solver file alone, and a file it names only where the service says it lacks it', async () => {
  const posted: unknown[] = [], put: Uint8Array[] = [];
  solver(async (path, init) => {
    if (path === '/api/solvers/gridkit/files/a.case.msgpack') {
      expect(init!.method).toBe('PUT');
      put.push(new Uint8Array(await (init!.body as Blob).arrayBuffer()));
      return new Response(null, { status: 204 });
    }
    if (init?.method !== 'PUT') return completed;
    expect(new Headers(init!.headers).get('Solver-Manifest')).toBe(testDigest);
    posted.push(JSON.parse(init!.body as string));
    return put.length ? new Response(null, { status: 201 }) : missing();
  });
  const service = await connected(), given = files(), run = service.start(study, given);
  for await (const _update of run.updates()) { /* Until it completes. */ }
  expect(posted).toEqual([study, study]);
  expect(put).toEqual([packed]);
  // The service holds the case now: another study of it goes up as its solver file alone.
  const next = { ...study, tmax: 2 };
  vi.mocked(crypto.randomUUID).mockReturnValue('8d623d74-3e07-422e-b55b-556d67827374');
  for await (const _update of service.start(next, given).updates()) { /* Until it completes. */ }
  expect(posted.at(-1)).toEqual(next);
  expect(put).toHaveLength(1);
  expect(given[0]!.open).toHaveBeenCalledOnce();
});

it('delivers terminal state to a slow observer', async () => {
  solver((path, init) => init?.method === 'PUT' && path === address ? new Response(null, { status: 201 }) : completed);
  const run = (await connected()).start(study, files()), observer = run.updates()[Symbol.asyncIterator]();
  expect((await observer.next()).value.state).toBe('preparing');
  for await (const update of run.updates()) if (update.state === 'completed') break;
  expect((await observer.next()).value).toEqual({ state: 'completed', progress: { rows: 10, range: [0, .9] } });
  expect((await observer.next()).done).toBe(true);
  expect((await run.artifacts).map(artifact => 'href' in artifact && artifact.href))
    .toEqual([false, expect.stringMatching(/^blob:/)]);
});

it('shows no progress until a row is recorded', async () => {
  const statuses = [{ state: 'running', rows: 0, range: null }, { state: 'running', rows: 3, range: [0, .2] }, completed];
  const fetch = solver((path, init) => init?.method === 'PUT' && path === address ? new Response(null, { status: 201 }) : statuses.shift());
  const updates = [];
  for await (const update of (await connected()).start(study, files()).updates()) updates.push(update.progress);
  expect(updates.at(-3)).toBeNull();
  expect(updates.slice(-2)).toEqual([{ rows: 3, range: [0, .2] }, { rows: 10, range: [0, .9] }]);
  // A heartbeat never advances the cursor.
  expect(fetch.mock.calls.map(([url]) => url).filter(url => url.includes('?from='))).toEqual([address + '?from=0', address + '?from=0', address + '?from=3']);
});

it('asks again what a dropped connection or a gateway left unanswered, and follows the run to its end', async () => {
  const statuses = [() => { throw new TypeError('Failed to fetch'); }, () => new Response(null, { status: 502 }),
    () => ({ state: 'running', rows: 3, range: [0, .2] }), () => new Response(null, { status: 504 }), () => completed];
  const fetch = solver((path, init) => init?.method === 'PUT' && path === address ? new Response(null, { status: 201 }) : statuses.shift()!());
  const states = [];
  for await (const update of (await connected()).start(study, files()).updates()) states.push(update.state);
  expect(states.slice(-2)).toEqual(['reconnecting', 'completed']);
  // Reconnection uses the last local commit.
  expect(fetch.mock.calls.map(([url]) => url).filter(url => url.includes('?from=')))
    .toEqual([address + '?from=0', address + '?from=0', address + '?from=0', address + '?from=3', address + '?from=3']);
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
  expect([...solver.models]).toEqual(testInfo.models);
  expect(solver.revision).toBe(testDigest);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('rejects missing digest and malformed metadata at discovery', async () => {
  for (const response of [
    Response.json(testInfo),
    Response.json({ engine: testInfo.engine }, { headers: { 'Solver-Manifest': testDigest } }),
    Response.json({ ...testInfo, models: Array(2).fill(testInfo.models[0]) }, { headers: { 'Solver-Manifest': testDigest } }),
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

it('bounds a stalled retry and keeps its original run ID', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  let attempts = 0;
  const fetch = solver((_path, init) => ++attempts === 1 ? new Response(null, { status: 502 })
    : new Promise<Response>((_, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason))));
  const run = (await connected()).start(study, files());
  run.accepted.catch(() => {});
  await vi.waitFor(() => expect(attempts).toBe(2));
  // The solver says nothing more for as long as the page has patience.
  await vi.advanceTimersByTimeAsync(30_000);
  await expect(run.accepted).rejects.toMatchObject({ code: 'unavailable' });
  expect(fetch.mock.calls.slice(1).map(([url]) => url)).toEqual([address, address]);
});

it('keeps a resumed transfer for as long as its rows keep arriving', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  // Rows that do not compress, so a share of the page's bytes is the same share of its rows.
  const rows = 100_000, values = new Float64Array(2 * rows);
  for (let row = 0; row < rows; row++) values.set([row, Math.sin(row * row)], 2 * row);
  const status = { state: 'completed', rows, range: [0, rows - 1] };
  const page = new Uint8Array(await frame({ ...status, first: 0, count: rows, columns: ['v'] }, values).arrayBuffer());
  const states: { state: string; progress: { rows: number } | null }[] = [];
  let attempts = 0;
  solver((_path, init) => {
    if (init?.method === 'PUT') return new Response(null, { status: 201 });
    if (++attempts === 1) return new Response(null, { status: 502 });
    // Most of the page, then the rest: each after most of the page's patience, and together longer than it.
    const parts = [page.subarray(0, page.length * .8), page.subarray(page.length * .8)];
    return new Response(new ReadableStream<Uint8Array>({
      // As fetch does: a request that is aborted loses the rest of its body.
      start(controller) { init!.signal!.addEventListener('abort', () => controller.error(init!.signal!.reason)); },
      async pull(controller) {
        if (parts.length === 1) await vi.waitFor(() => expect(states.some(update => update.progress?.rows)).toBe(true));
        await vi.advanceTimersByTimeAsync(20_000);
        if (init!.signal!.aborted) return;
        controller.enqueue(parts.shift()!);
        if (!parts.length) controller.close();
      },
    }), { headers: { 'Content-Type': 'application/gzip' } });
  });
  const run = (await connected()).start(study, files());
  const watched = (async () => { for await (const update of run.updates()) states.push(update); })();
  await vi.waitFor(() => expect(attempts).toBe(2));
  await watched;
  expect(states.map(update => update.state)).toContain('reconnecting');
  expect(states.at(-1)).toMatchObject({ state: 'completed', progress: { rows } });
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
    stopped.then(() => ({state: 'cancelled', rows: 0, range: null})));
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
    if (cancelled) return { state: 'cancelled', rows: 4, range: [0, .3] };
    // A long-poll answers when something changes, never at once with what was already heard.
    return new Promise(resolve => setTimeout(() => resolve({ state: 'running', rows: 4, range: [0, .3] }), 5));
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
  const statuses = [{ state: 'running', rows: 3, range: [0, .2] }, completed];
  const fetch = solver((_, init) => init?.method === 'PUT' ? new Response(null, { status: 201 }) : statuses.shift());
  const run = (await connected()).start(study, files());
  let last;
  for await (const update of run.updates()) last = update;
  expect(last).toMatchObject({ state: 'completed' });
  expect(fetch.mock.calls.map(([url]) => url).filter(url => url.includes('?from=')))
    .toEqual([address + '?from=0', address + '?from=3']);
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
  const revoke = vi.spyOn(URL, 'revokeObjectURL');
  await csv.write(new WritableStream({ async write(chunk) {
    if (!text) {
      await run.release();
      await expect(run.results()).rejects.toMatchObject({ code: 'expired' });
      expect(revoke).not.toHaveBeenCalled();
    }
    text += new TextDecoder().decode(chunk);
  } }));
  await vi.waitFor(() => expect(revoke).toHaveBeenCalledOnce());
  expect(text.split('\n')).toHaveLength(12);
  expect(text.startsWith('t,v,a\n')).toBe(true);
  expect(fetch).not.toHaveBeenCalled();
});

it('retries the same run ID after losing a start receipt', async () => {
  let attempts = 0;
  const fetch = solver((path, init) => {
    if (init?.method === 'PUT') {
      if (!attempts++) throw new TypeError('Connection lost');
      return new Response(null, { status: 204 });
    }
    if (path === address) return completed;
    throw new Error(path);
  });
  const run = (await connected()).start(study, files());
  const states = [];
  for await (const update of run.updates()) states.push(update.state);
  expect(states.at(-1)).toBe('completed');
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/solvers/gridkit/', address, address, address + '?from=0', address + '/log']);
});

it.each(['expired', 'session_ended'])('keeps partial results available for export after %s', async code => {
  let sent = false;
  solver((_, init) => {
    if (init?.method === 'PUT') return new Response(null, { status: 201 });
    if (sent) return Response.json({ code, message: 'Expired.' }, { status: 410 });
    sent = true;
    return { state: 'running', rows: 3, range: [0, .2] };
  });
  const run = (await connected()).start(study, files());
  let last;
  for await (const update of run.updates()) last = update;
  expect(last).toMatchObject({ state: 'failed', error: { code }, progress: { rows: 3 } });
  expect((await run.artifacts).map(item => item.name)).toEqual(['results']);
  const reader = openReader(await run.results());
  expect((await reader.rows({ columns: ['v'], maxBytes: 64 })).samples.times.length).toBe(3);
  reader.close();
});

it('recovers a mid-body reset from the committed row without starting or cancelling again', async () => {
  const first = 1 << 16, rows = first + 1;
  const status = { ...completed, rows, range: [0, first] };
  const data = new Float64Array(rows * 2);
  for (let i = 0; i < rows; i++) data.set([i, i * 2], 2 * i);
  let attempts = 0;
  const fetch = solver((path, init) => {
    if (init?.method === 'PUT') return new Response(null, { status: 201 });
    if (path !== address) throw new Error(path);
    if (attempts++) return frame({ ...status, first, count: 1 }, Float64Array.of(first, first * 2));
    // The compressed stream ends in the middle of the last row.
    return frame({ ...status, first: 0, count: rows, columns: ['v'] }, data.slice(0, -1));
  });
  const run = (await connected()).start(study, files()), updates = [];
  for await (const update of run.updates()) updates.push(update);
  expect(updates).toContainEqual({ state: 'reconnecting', progress: { rows: first, range: [0, first - 1] } });
  expect(updates.at(-1)).toMatchObject({ state: 'completed', progress: { rows } });
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/solvers/gridkit/', address,
    address + '?from=0', address + '?from=' + first, address + '/log']);
  const reader = openReader(await run.results());
  const { samples } = await reader.rows({ columns: ['v'], from: first - 1, maxBytes: 32 });
  expect([...samples.values]).toEqual([2 * (first - 1), 2 * first]);
  reader.close();
});

it.each(['completed', 'cancelled', 'failed'])('drains all pages of a %s run before finishing', async state => {
  const status = { state, rows: 2, range: [0, .1], ...state === 'failed' && { error: { code: 'output', message: 'Failed.' } } };
  let first = 0;
  solver((_, init) => {
    if (init?.method === 'PUT') return new Response(null, { status: 201 });
    const bytes = frame({ ...status, first, count: 1, ...!first && { columns: ['v'] } }, Float64Array.of(first / 10, first));
    first++;
    return bytes;
  });
  const run = (await connected()).start(study, files()), updates = [];
  for await (const update of run.updates()) updates.push(update);
  expect(updates.at(-2)).toMatchObject({ state: 'receiving', progress: { rows: 1 } });
  expect(updates.at(-1)).toMatchObject({ state, progress: { rows: 2 } });
});

it('says the code a waiting solver asks its operator about, and reads again with it', async () => {
  const base = 'https://solver.test/lab/', waiting = { 'Retry-After': '1', 'Solver-Approval': '482913' };
  const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 202, headers: waiting })).mockResolvedValueOnce(root());
  vi.stubGlobal('fetch', fetch);
  const approval = vi.fn(), solver = await openSolver({ kind: 'http', address: base }, undefined, approval);
  opened.push(solver);
  expect(solver.revision).toBe(testDigest);
  expect(approval.mock.calls).toEqual([['482913']]);
  expect(fetch.mock.calls.map(([url, init]) => [url, init.method ?? 'GET', init.headers])).toEqual([
    [base, 'GET', {}], [base, 'GET', { 'Solver-Approval': '482913' }],
  ]);
});

it('says no solver answered where the browser says only that a request failed', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
  await expect(connected()).rejects.toMatchObject({ code: 'unavailable', message: 'No solver answered at this address.' });
});

it('refuses an unbounded wait for a manifest', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 202, headers: { 'Retry-After': '999999' } }));
  vi.stubGlobal('fetch', fetch);
  await expect(connected()).rejects.toThrow('retry interval');
  expect(fetch).toHaveBeenCalledOnce();
});

it('refuses to wait on a solver that names no code to approve', async () => {
  for (const code of [null, '48291', 'abcdef']) {
    const headers = { 'Retry-After': '1', ...code && { 'Solver-Approval': code } };
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 202, headers }));
    vi.stubGlobal('fetch', fetch);
    await expect(connected()).rejects.toThrow('approval code');
    expect(fetch).toHaveBeenCalledOnce();
  }
});
