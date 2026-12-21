import { openReader, type RowsQuery } from 'solver';
import { client } from '../transport/client.js';
import { serve } from '../transport/server.js';
import { serveResults } from '../results/server.js';
import type { RunStatus } from '../transport/protocol.js';
import { RowStore, type Blocks, type RowFile } from '../storage/rows.js';
import { afterEach, expect, it, vi } from 'vitest';
import { testInfo } from '../../test/solver.js';
import fixture from '../../test/stream.json';
import { conformance } from '../../test/conformance.js';
import { wasmBackend } from './backend.js';
import { launcher, engineStudy, type EngineCommand, type EngineEvent, type EngineRun, type EngineWorker } from './engine.js';
import { Host } from './host.js';
import { Output } from './output.js';

/** A file held in memory, read and written by position as OPFS's sync access handles are. */
const memory = (): Blocks => {
  let data = new Uint8Array(0), size = 0;
  return {
    read(into, at) { const count = Math.max(0, Math.min(into.length, size - at)); into.set(data.subarray(at, at + count)); return count; },
    write(from, at) {
      if (at + from.length > data.length) { const grown = new Uint8Array(Math.max(at + from.length, 2 * data.length)); grown.set(data); data = grown; }
      data.set(from, at); size = Math.max(size, at + from.length);
      return from.length;
    },
  };
};
const names = (count: number) => Array.from({ length: count }, (_, i) => `c${i}`);
const storeOf = (columns: readonly string[]) => new RowStore(columns, memory());
/** Rows of [i/rate, value(i, c)…] from `first` to `last`. */
const rowsOf = (first: number, last: number, columns: number, rate: number, value: (i: number, c: number) => number) =>
  Float64Array.from({ length: (last - first) * (columns + 1) }, (_, k) => {
    const i = first + Math.floor(k / (columns + 1)), c = k % (columns + 1);
    return c ? value(i, c - 1) : i / rate;
  });
/** What `act` throws. */
const thrown = (act: () => unknown) => { try { act(); } catch (cause) { return cause; } };

// The store, as the solver service's store_test.go checks it.

it('reads whole rows a batch at a time, keeping the columns asked for in the order asked, however wide the rows', () => {
  const width = 200, store = storeOf(names(width)), columns = [width - 1, 3, 0], value = (i: number, c: number) => i * 1000 + c;
  store.append(rowsOf(0, 1001, width, 100, value));
  // A batch holds 652 rows of 201 values: the second read spans two.
  for (const [first, count] of [[0, 1], [1, 1000], [1001, 0]] as const) {
    const rows = Array.from({ length: count }, (_, k) => first + k);
    expect([...store.read(first, count, columns)], `${count} from ${first}`)
      .toEqual([...rows.map(i => i / 100), ...rows.flatMap(i => columns.map(c => value(i, c)))]);
  }
});

it('keeps column order across simultaneous reads, repeated packets and a change of selection', async () => {
  const { local, start, emit, reader } = host();
  await local.start('a', new AbortController().signal, start);
  emit({ kind: 'columns', columns: ['a', 'b'] });
  emit({ kind: 'rows', rows: Float64Array.of(0, 11, 12, 1, 21, 22) });
  emit({ kind: 'exit', status: 0 });
  const results = reader('a'), pair = ['b', 'a'], one = ['a'];
  const read = async (columns: string[], from: number) =>
    [...(await results.rows({ columns, from, count: 1, maxBytes: 24 })).samples.values];
  try {
    expect(await Promise.all([read(pair, 0), read(pair, 1), read(one, 1), read(one, 0), read(pair, 1)]))
      .toEqual([[12, 11], [22, 21], [21], [11], [22, 21]]);
  } finally { results.close(); }
});

it('reads a narrow window from a wide row without fetching the rest and refuses partial writes', () => {
  const file = memory(), read = vi.spyOn(file, 'read'), store = new RowStore(names(1000), file);
  store.append(rowsOf(0, 3, 1000, 1, (row, column) => row * 1000 + column));
  expect([...store.read(2, 1, [505, 503, 504])]).toEqual([2, 2505, 2503, 2504]);
  expect(read.mock.calls.reduce((total, [bytes]) => total + bytes.byteLength, 0)).toBe(24);
  expect(() => store.append(Float64Array.of(3, 1))).toThrow('incomplete row');
  expect(store.extent.rows).toBe(3);
});

it('bounds synchronous storage reads for narrow queries even with a large reply budget', () => {
  const store = storeOf(names(10_000));
  expect(store.readCapacity([7])).toBe(64);
  expect(store.readCapacity([7, 5000])).toBe(32);
  expect(store.readCapacity(Array.from({ length: 5000 }, (_, i) => 2 * i))).toBeLessThan(220);
});

it('reads around a time, keeping equal times and gaps', () => {
  const store = storeOf(['c']);
  store.append(Float64Array.of(0, 1, 1, 2, 1, 3, 2, NaN));
  const view = store.extent, first = store.rowAt(view, 1);
  expect(first).toBe(2);
  expect([...store.read(first, 2, [0])]).toEqual([1, 2, 3, NaN]);
  // A pinned revision stops where it was.
  expect(store.rowAt({ ...view, rows: 2 }, 30)).toBe(1);
  expect(store.rowAt({ ...view, rows: 0 }, 30)).toBe(0);
  expect(store.rowAt(view, -5)).toBe(0);
});

it('refuses unordered or invalid times', () => {
  const store = storeOf(['a']);
  store.append(Float64Array.of(1, 0, 2, 0));
  for (const rows of [[1.5, 0], [NaN, 0], [Infinity, 0]]) expect(thrown(() => store.append(Float64Array.from(rows)))).toMatchObject({ code: 'output' });
  expect(store.extent.rows).toBe(2);
});

it('names what is wrong with a selection', () => {
  const store = storeOf(['a', 'b']);
  expect(store.selection(['b', 'a'])).toEqual([1, 0]);
  expect(() => store.selection(['missing'])).toThrow('missing');
  expect(() => store.selection(['a', 'a'])).toThrow('once');
});

it('writes lossless CSV with 17 significant digits', () => {
  const store = storeOf(['Bus_1_Vm', 'Bus_1_Va']);
  store.append(Float64Array.of(0, 1.0370926850709157, -7.4044198300630096e-02, 1e-320, -0, NaN));
  const text = [...store.csv(store.extent)].map(chunk => new TextDecoder().decode(chunk)).join('');
  expect(text).toBe('t,Bus_1_Vm,Bus_1_Va\n0.0000000000000000e+00,1.0370926850709157e+00,-7.4044198300630096e-02\n'
    + '9.9998886718268301e-321,-0.0000000000000000e+00,NaN\n');
});

it('refuses reads once retired', () => {
  const store = storeOf(['a']);
  store.append(Float64Array.of(0, 1));
  store.retire();
  expect(() => store.read(0, 1, [0])).toThrow('expired');
});

// The solver in the page: a run's life, read back through a reader's own port.

function host() {
  const statuses: { run: string; status: RunStatus }[] = [], removed: string[] = [];
  let report: (event: EngineEvent) => void = () => {}, stopped = 0;
  const local = new Host({
    recording: async run => ({ file: memory(), remove: async () => { removed.push(run); } }) satisfies RowFile,
    launch: (_run, events) => { report = events; return { stop: () => { stopped++; } }; },
    status: (run, status) => statuses.push({ run, status }),
  });
  /** A reader of `run`, answered by the host as a solver's worker answers one. */
  const reader = (run: string) => {
    const { port1, port2 } = new MessageChannel();
    const source = local.recordings.get(run);
    serveResults(port1, source);
    return openReader(port2);
  };
  const start = async (): Promise<EngineRun> => ({ solver: {}, files: {} });
  return { local, statuses, removed, start, reader, emit: (event: EngineEvent) => report(event), stopped: () => stopped };
}
const last = (statuses: { status: RunStatus }[]) => statuses.at(-1)!.status;
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

// Local queries share the same row reader for native and in-page runs.

/** A host whose run `a` recorded the shared fixture's rows, then completed. */
async function recorded() {
  const { local, start, emit } = host();
  await local.start('a', new AbortController().signal, start);
  emit({ kind: 'columns', columns: fixture.columns });
  emit({ kind: 'rows', rows: Float64Array.from(fixture.rows.flat()) });
  emit({ kind: 'exit', status: 0 });
  return local;
}

it('reads and rejects queries according to the shared fixture', async () => {
  const local = await recorded(), signal = new AbortController().signal;
  for (const read of fixture.reads) {
    const { query, code, first = 0, count = 0 } = read as { query: RowsQuery; code?: string; first?: number; count?: number };
    const answered = local.recordings.get('a').rows(query, signal);
    if (code) { await expect(answered, JSON.stringify(query)).rejects.toMatchObject({ code }); continue; }
    const { samples, ...header } = await answered, rows = fixture.rows.slice(first, first + count);
    expect({ ...header, first: samples.first, count: samples.times.length, values: [...samples.times, ...samples.values] }, JSON.stringify(query)).toEqual({
      rows: fixture.rows.length, state: 'completed', range: [0, fixture.rows.length - 1], first, count,
      values: [...rows.map(([t]) => t), ...rows.map(([, v]) => v)],
    });
  }
});

it('runs a study and reads it back through the page\'s reader as the solver service would answer', async () => {
  const { local, statuses, start, reader, emit } = host(), signal = new AbortController().signal;
  await local.start('a', new AbortController().signal, start);
  // Until GridKit records, the run is preparing: nothing is said of it.
  expect(statuses).toEqual([]);
  emit({ kind: 'columns', columns: ['v'] });
  expect(last(statuses)).toMatchObject({ state: 'running', rows: 0, range: null });
  const results = reader('a'), waiting = results.rows({ columns: ['v'], from: 0, wait: true, maxBytes: 4096 }, signal);
  emit({ kind: 'rows', rows: Float64Array.of(0, 1.1, 1, 0.7) });
  emit({ kind: 'log', text: '[\x1b[33;1mWARNING\x1b[0m] Hygov: effective Hdam raised' });
  emit({ kind: 'exit', status: 0 });
  const rows = await waiting;
  expect([...rows.samples.times]).toEqual([0, 1]);
  expect([...rows.samples.values]).toEqual([1.1, 0.7]);
  await settle();
  expect(statuses.at(-1)).toMatchObject({ run: 'a', status: { state: 'completed', rows: 2, range: [0, 1] } });
  const log = await local.recordings.get('a').artifact('log');
  expect(await (await fetch(log.header!.href!)).text()).toBe('[WARNING] Hygov: effective Hdam raised\n');
  const { state, samples } = await results.rows({ columns: ['v'], at: 0.5, maxBytes: 4096 }, signal);
  expect({ state, first: samples.first, values: [...samples.values] }).toEqual({ state: 'completed', first: 0, values: [1.1, 0.7] });
  await expect(results.rows({ columns: ['missing'], maxBytes: 4096 }, signal)).rejects.toMatchObject({ code: 'invalid' });
  results.close();

  const chunks: string[] = [];
  for await (const chunk of (await local.recordings.get('a').artifact('results')).parts!) chunks.push(new TextDecoder().decode(chunk));
  expect(chunks.join('')).toBe('t,v\n0.0000000000000000e+00,1.1000000000000001e+00\n1.0000000000000000e+00,6.9999999999999996e-01\n');
});

it('publishes every batch the engine delivers, even when two arrive together', async () => {
  const { local, start, emit, statuses } = host(), signal = new AbortController().signal;
  await local.start('a', signal, start);
  emit({ kind: 'columns', columns: ['v'] });
  emit({ kind: 'rows', rows: Float64Array.of(0, 1) });
  const waiting = local.recordings.get('a').rows({ columns: ['v'], from: 1, wait: true, maxBytes: 4096 }, signal);
  emit({ kind: 'rows', rows: Float64Array.of(1, 2, 2, 3) });
  try {
    expect(last(statuses)).toMatchObject({ state: 'running', rows: 3, range: [0, 2] });
    expect(await waiting).toMatchObject({ state: 'running', samples: { first: 1, times: { length: 2 } } });
  } finally { emit({ kind: 'exit', status: 0 }); }
});

it('stops holding a read for more rows as soon as its reader leaves', async () => {
  const { local, start, emit } = host(), leaving = new AbortController();
  await local.start('a', new AbortController().signal, start);
  emit({ kind: 'columns', columns: ['v'] });
  const held = local.recordings.get('a').rows({ columns: ['v'], from: 0, wait: true, maxBytes: 4096 }, leaving.signal);
  leaving.abort();
  await expect(held).rejects.toMatchObject({ name: 'AbortError' });
});

it('fails a run that exits badly, records nothing or what cannot be trusted, as the solver service says it', async () => {
  for (const [events, error] of [
    [[{ kind: 'columns', columns: ['Bus_1_Va', 'Bus_1_Va'] }], { code: 'output', message: 'Invalid recording columns.' }],
    [[{ kind: 'columns', columns: [''] }], { code: 'output', message: 'Invalid recording columns.' }],
    [[{ kind: 'columns', columns: ['v'] }, { kind: 'exit', status: 1 }], { code: 'simulation', message: 'DynamicSimulation exited with code 1.' }],
    [[{ kind: 'log', text: '[\x1b[33;1mWARNING\x1b[0m] Hygov: Tr raised' },
      { kind: 'log', text: '[ERROR][rank 0][/tmp/sundials/src/idas/idas.c:5778][IDAHandleFailure] At t = 1.94, the corrector convergence failed.' },
      { kind: 'log', text: '[\x1b[1;31mERROR\x1b[0m] DynamicSimulation failed: Method in Ida class failed!' }, { kind: 'exit', status: 1 }],
      { code: 'simulation', message: 'At t = 1.94, the corrector convergence failed.' }],
    [[{ kind: 'log', text: "[\x1b[1;31mERROR\x1b[0m] DynamicSimulation failed: [json.exception.out_of_range.403] key 'tmax' not found" }, { kind: 'exit', status: 1 }],
      { code: 'simulation', message: "key 'tmax' not found" }],
    [[{ kind: 'columns', columns: ['v'] }, { kind: 'exit', status: 0 }], { code: 'output', message: 'DynamicSimulation recorded no samples.' }],
    [[{ kind: 'columns', columns: ['v'] }, { kind: 'rows', rows: Float64Array.of(1, 0, 0, 0) }], { code: 'output', message: 'The recording\'s times are not ordered.' }],
    [[{ kind: 'error', code: 'output', message: 'The recording has no time column.' }], { code: 'output', message: 'The recording has no time column.' }],
    [[{ kind: 'error', code: 'simulation', message: 'Aborted(OOM)' }], { code: 'simulation', message: 'Aborted(OOM)' }],
  ] as [EngineEvent[], object][]) {
    const { local, statuses, start, emit } = host();
    await local.start('a', new AbortController().signal, start);
    for (const event of events) emit(event);
    await settle();
    expect(last(statuses)).toMatchObject({ state: 'failed', error });
  }
});

it('cancels at once, refuses a second study while one runs, and retains results until release', async () => {
  const { local, statuses, removed, start, reader, emit, stopped } = host(), signal = new AbortController().signal;
  await local.start('a', new AbortController().signal, start);
  emit({ kind: 'columns', columns: ['v'] });
  emit({ kind: 'rows', rows: Float64Array.of(0, 1) });
  await expect(local.start('b', new AbortController().signal, start)).rejects.toMatchObject({ code: 'busy' });
  await local.cancel('a');
  expect(stopped()).toBe(1);
  expect(last(statuses)).toMatchObject({ state: 'cancelled', rows: 1 });
  const results = reader('a');
  await local.start('b', new AbortController().signal, start);
  expect(removed).toEqual([]);
  expect((await results.rows({ columns: ['v'], maxBytes: 4096 }, signal)).samples.values[0]).toBe(1);
  await local.recordings.release('a');
  expect(removed).toEqual([]);
  expect(() => reader('a')).toThrow();
  expect((await results.rows({ columns: ['v'], maxBytes: 4096 }, signal)).samples.values[0]).toBe(1);
  results.close();
  await vi.waitFor(() => expect(removed).toEqual(['a']));
  const pending = reader('b');
  await expect(pending.rows({ columns: ['v'], maxBytes: 4096 }, signal)).rejects.toMatchObject({ code: 'unavailable' });
  pending.close();
});

it('rejects a second start before requesting files and retries a failed preparation', async () => {
  const { local, start } = host(), signal = new AbortController().signal;
  let reject!: (error: Error) => void;
  const first = local.start('first', signal, () => new Promise((_resolve, fail) => { reject = fail; }));
  const read = vi.fn(start);
  await expect(local.start('second', signal, read)).rejects.toMatchObject({ code: 'busy' });
  expect(read).not.toHaveBeenCalled();
  reject(new Error('File unavailable'));
  await expect(first).rejects.toThrow('File unavailable');
  await local.start('retry', signal, read);
  expect(read).toHaveBeenCalledOnce();
});

it('preserves the previous recording on abort during allocation and on launch failure', async () => {
  const signal = new AbortController().signal, cancelled = new AbortController(), removed: string[] = [];
  const local = new Host({
    recording: async run => {
      if (run === 'aborted') cancelled.abort();
      return { file: memory(), remove: async () => { removed.push(run); } };
    },
    launch: (input, emit) => {
      if ('fail' in input.solver) throw new Error('Engine unavailable');
      emit({ kind: 'columns', columns: ['v'] });
      emit({ kind: 'rows', rows: Float64Array.of(0, 1) });
      emit({ kind: 'exit', status: 0 });
      return { stop() {} };
    },
    status() {},
  });
  const input = async () => ({ solver: {}, files: {} });
  await local.start('original', signal, input);
  await settle();
  await expect(local.start('aborted', cancelled.signal, input)).rejects.toMatchObject({ name: 'AbortError' });
  await expect(local.start('failed', signal, async () => ({ solver: { fail: true }, files: {} }))).rejects.toThrow('Engine unavailable');
  expect(removed).toEqual(['aborted', 'failed']);
  expect((await local.recordings.get('original').rows({ columns: ['v'], maxBytes: 4096 }, signal)).rows).toBe(1);
  await local.start('retry', signal, input);
  expect(removed).not.toContain('original');
  local.close();
  expect(removed).toContain('original');
});

// GridKit's output, read in its engine's worker as the solver service reads its recording.

afterEach(() => { vi.restoreAllMocks(); });

/** An Output on a clock the test moves, and what it sends, with what each send moves. */
function outputOf() {
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const sent: { event: EngineEvent; moved?: Transferable[] | undefined }[] = [];
  return { output: new Output((event, moved) => { sent.push({ event, moved }); }), sent, wait: (ms: number) => { now += ms; } };
}
/** A recording as GridKit writes it: its header line, then its rows as doubles. */
function recordingOf(header: string, ...values: number[]) {
  const line = new TextEncoder().encode(`${header}\n`), bytes = new Uint8Array(line.length + 8 * values.length);
  bytes.set(line); bytes.set(new Uint8Array(Float64Array.from(values).buffer), line.length);
  return bytes;
}
type Ended = Parameters<Output['end']>[0];
const exited: Ended = { kind: 'exit', status: 0 };
const untrusted = (message: string): EngineEvent => ({ kind: 'error', code: 'output', message });

it('reads a header however it is split, and transfers exactly the completed rows on a timed flush', () => {
  // An 8-byte header, then three rows of 24 bytes.
  const { output, sent, wait } = outputOf(), bytes = recordingOf(' t,a,b\r', 0, 1, 2, 1, 3, 4, 2, 5, 6);
  output.write(bytes.subarray(0, 3));
  output.write(bytes.subarray(3, 38));
  expect(sent.map(({ event }) => event)).toEqual([{ kind: 'columns', columns: ['a', 'b'] }]);
  wait(50);
  output.write(bytes.subarray(38, 68));
  const { event, moved } = sent[1]!, { rows } = event as Extract<EngineEvent, { kind: 'rows' }>;
  expect({ rows: [...rows], size: rows.byteLength, moved }).toEqual({ rows: [0, 1, 2, 1, 3, 4], size: 48, moved: [rows.buffer] });
  output.write(bytes.subarray(68));
  expect(sent).toHaveLength(2);
  output.end(exited);
  expect(sent.slice(2).map(({ event }) => event)).toEqual([{ kind: 'rows', rows: Float64Array.of(2, 5, 6) }, exited]);
});

it('keeps complete batches row-aligned across writes wider than the target', () => {
  const { output, sent } = outputOf();
  output.write(recordingOf('t,a,b'));
  const input = rowsOf(0, 100_000, 2, 1, (row, column) => row + column);
  output.write(new Uint8Array(input.buffer));
  output.end(exited);
  const rows = sent.map(({ event }) => event).filter(event => event.kind === 'rows');
  expect(rows).toHaveLength(3);
  expect(rows.reduce((sum, event) => sum + event.rows.length, 0)).toBe(input.length);
  expect(rows.every(event => event.rows.length % 3 === 0 && event.rows.buffer.byteLength <= 1 << 20)).toBe(true);
  expect([...rows.at(-1)!.rows.slice(-3)]).toEqual([99999, 99999, 100000]);
});

it('refuses a recording it cannot trust from a GridKit that succeeded, as the solver service does, and reads none of it after', () => {
  for (const [bytes, said] of [
    [recordingOf('a,b', 0, 1), [untrusted('The recording has no time column.')]],
    [recordingOf('t', 0), [untrusted('The recording has no time column.')]],
    [recordingOf('t,a', 0, 1, 2), [{ kind: 'columns', columns: ['a'] }, { kind: 'rows', rows: Float64Array.of(0, 1) }, untrusted('The recording ends in an incomplete row.')]],
    [recordingOf('t,a', 0, 1).subarray(0, -3), [{ kind: 'columns', columns: ['a'] }, untrusted('The recording ends in an incomplete row.')]],
    [new TextEncoder().encode('t,a'), [untrusted('The recording ends in its header.')]],
    [new Uint8Array(), [exited]],
  ] as [Uint8Array, EngineEvent[]][]) {
    const { output, sent } = outputOf();
    output.write(bytes);
    output.end(exited);
    expect(sent.map(({ event }) => event), new TextDecoder().decode(bytes)).toEqual(said);
  }
});

it('says why GridKit failed, rather than that its recording was cut short: its output flushes at buffer boundaries, not rows', () => {
  for (const [bytes, read] of [
    [recordingOf('t,a', 0, 1, 2), [{ kind: 'columns', columns: ['a'] }, { kind: 'rows', rows: Float64Array.of(0, 1) }]],
    [new TextEncoder().encode('t,a'), []],
  ] as [Uint8Array, EngineEvent[]][]) {
    for (const ended of [{ kind: 'exit', status: 3 }, { kind: 'error', code: 'simulation', message: 'Aborted(OOM)' }] as Ended[]) {
      const { output, sent } = outputOf();
      output.write(bytes);
      output.end(ended);
      expect(sent.map(({ event }) => event), JSON.stringify(ended)).toEqual([...read, ended]);
    }
  }
});

// The engine compiles on demand and gives each run its own worker.

it('opens the packaged solver from its image sidecars and reports an unavailable recording lock on start', async () => {
  const { port1, port2 } = new MessageChannel();
  const parent = { async *keys() {}, getDirectoryHandle: vi.fn() };
  const directory = vi.fn(async () => ({ getDirectoryHandle: async () => parent })), worker = vi.fn();
  const request = vi.fn().mockRejectedValue(new Error('Recording lock refused'));
  const read = vi.fn(async (url: URL) => {
    const name = url.pathname.split('/').at(-1);
    if (name === 'component-manifest.json') return Response.json(testInfo.models);
    if (name === 'versions.json') return Response.json(testInfo.engine);
    throw new Error(`Unexpected engine download: ${url}`);
  });
  vi.stubGlobal('self', port2);
  vi.stubGlobal('fetch', read);
  vi.stubGlobal('Worker', worker);
  vi.stubGlobal('navigator', { storage: { getDirectory: directory }, locks: { request } });
  vi.stubGlobal('FileSystemFileHandle', class { createSyncAccessHandle() {} });
  try {
    await import('./worker.js');
    const solver = await client(port1, { kind: 'wasm', address: 'https://example.test/engine/DynamicSimulation.mjs' });
    expect(solver.engine).toEqual(testInfo.engine);
    expect(read.mock.calls.map(([url]) => url.href).sort()).toEqual([
      'https://example.test/engine/component-manifest.json',
      'https://example.test/engine/versions.json',
    ]);
    expect(directory).not.toHaveBeenCalled();
    expect(worker).not.toHaveBeenCalled();
    const run = solver.start({}, []);
    const updates = run.updates()[Symbol.asyncIterator]();
    expect((await updates.next()).value).toMatchObject({ state: 'preparing' });
    await expect(updates.next()).rejects.toThrow('Recording lock refused');
    expect(request).toHaveBeenCalledOnce();
    expect(parent.getDirectoryHandle).not.toHaveBeenCalled();
    solver.close();
  } finally {
    port1.close(); port2.close();
    vi.unstubAllGlobals();
  }
});

it('points a solver file at where the engine keeps its files and its recording, and refuses a name that is a path', () => {
  const settings = { tmax: 1, dt_monitor: 0.02, max_steps: 0, future: { flags: [false, null] },
    events: [{ type: 'future_event', payload: [1, 2] }] };
  expect(engineStudy({ ...settings, system_model_file: 'a.case.msgpack', state_file: 'b.state.msgpack', partition_file: 'p.partition.msgpack', output_file: 'custom.csv' }).settings)
    .toEqual({ ...settings, system_model_file: '/files/a.case.msgpack', state_file: '/files/b.state.msgpack',
      partition_file: '/files/p.partition.msgpack', output_file: '/run/rows', output_format: 'binary' });
  expect(() => engineStudy({})).toThrow('packed GridKit case');
  expect(() => engineStudy({ system_model_file: 'a.case.json' })).toThrow('packed GridKit case');
  expect(() => engineStudy({ system_model_file: 'a.case.msgpack', state_file: 'b.state.json' })).toThrow('packed GridKit state');
  expect(() => engineStudy({ system_model_file: 'a.case.msgpack', partition_file: 'p.state.msgpack' })).toThrow('packed GridKit partition');
  for (const name of ['../a.case.msgpack', '/etc/passwd', 'a/b.json', '.hidden', '', 7])
    expect(() => engineStudy({ system_model_file: name }), String(name)).toThrow('names no plain file');
});

/** An engine worker as the solver sees one: its script loads or does not, then GridKit is readied in it or is not. */
class Worked {
  onmessage: Worker['onmessage'] = null;
  onerror: Worker['onerror'] = null;
  given: EngineCommand['kind'][] = [];
  terminated = false;
  constructor(readonly behaviour: 'ready' | 'unloadable' | 'unpreparable' | 'uncloneable') {
    // A script that cannot load fails before anything is said to it, with no message.
    if (behaviour === 'unloadable') queueMicrotask(() => this.onerror?.call(this as never, { message: '', preventDefault() {} } as ErrorEvent));
  }
  postMessage(command: EngineCommand) {
    this.given.push(command.kind);
    if (this.behaviour === 'uncloneable') throw new DOMException('Cannot send module', 'DataCloneError');
    const say = (data: EngineEvent) => queueMicrotask(() => this.onmessage?.call(this as never, { data } as MessageEvent));
    if (command.kind === 'run') { say({ kind: 'columns', columns: ['v'] }); say({ kind: 'exit', status: 0 }); }
    else say(this.behaviour === 'ready' ? { kind: 'ready' } : { kind: 'error', code: 'simulation', message: 'GridKit could not be instantiated.' });
  }
  terminate() { this.terminated = true; }
}
/** GridKit for runs, its workers made as `behaviours` says in turn, and what each run reports. */
function runs(behaviours: Worked['behaviour'][], compile = async () => ({}) as WebAssembly.Module) {
  const spawned: Worked[] = [];
  const launch = launcher('DynamicSimulation.mjs', () => {
    const worker = new Worked(behaviours[spawned.length] ?? 'ready');
    spawned.push(worker);
    return worker as unknown as EngineWorker;
  }, compile);
  const run = () => {
    const events: EngineEvent[] = [];
    return { events, ...launch({ solver: {}, files: {} }, event => events.push(event)) };
  };
  return { spawned, run };
}
const kinds = (events: readonly EngineEvent[]) => events.map(event => event.kind);

it('waits until a run to compile GridKit, reuses the module, and releases each worker', async () => {
  const compile = vi.fn(async () => ({}) as WebAssembly.Module);
  const { spawned, run } = runs([], compile);
  expect(spawned).toHaveLength(0);
  expect(compile).not.toHaveBeenCalled();
  const { events } = run();
  await vi.waitFor(() => expect(kinds(events)).toEqual(['columns', 'exit']));
  const again = run();
  await vi.waitFor(() => expect(kinds(again.events)).toEqual(['columns', 'exit']));
  expect(compile).toHaveBeenCalledTimes(1);
  expect(spawned.map(worker => worker.given)).toEqual([['prepare', 'run'], ['prepare', 'run']]);
  expect(spawned.every(worker => worker.terminated)).toBe(true);
});

it('replaces a GridKit that could not load, and fails the run with why only when its replacement cannot either', async () => {
  const replaced = runs(['unloadable', 'ready']), { events } = replaced.run();
  await vi.waitFor(() => expect(kinds(events)).toEqual(['columns', 'exit']));
  expect(replaced.spawned.map(worker => [worker.given.includes('run'), worker.terminated])).toEqual([[false, true], [true, true]]);
  const failed = runs(['unpreparable', 'unpreparable']), run = failed.run();
  await vi.waitFor(() => expect(run.events).toEqual([{ kind: 'error', code: 'simulation', message: 'GridKit could not start: GridKit could not be instantiated.' }]));
  expect(failed.spawned.map(worker => worker.given.includes('run'))).toEqual([false, false]);
});

it('reports a module the browser cannot send to the engine worker', async () => {
  const { run, spawned } = runs(['uncloneable', 'uncloneable']);
  const { events } = run();
  await vi.waitFor(() => expect(events).toEqual([{ kind: 'error', code: 'simulation', message: 'GridKit could not start: Cannot send module' }]));
  expect(spawned.every(worker => worker.terminated)).toBe(true);
});

it('downloads GridKit again after a download fails, and starts no run that was stopped while it waited', async () => {
  let downloads = 0;
  const { spawned, run } = runs([], async () => { if (!downloads++) throw new TypeError('Failed to fetch'); return {} as WebAssembly.Module; });
  const { events } = run();
  await vi.waitFor(() => expect(kinds(events)).toEqual(['columns', 'exit']));
  expect(downloads).toBe(2);
  const stopped = run();
  stopped.stop();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(stopped.events).toEqual([]);
  expect(spawned.some(worker => worker.given.filter(kind => kind === 'run').length > 1)).toBe(false);
  expect(spawned.filter(worker => worker.given.includes('run')).every(worker => worker.terminated)).toBe(true);
});

// The solver in the page, held to the contract every solver meets: its host in this thread, GridKit a stand-in writing rows.

/** GridKit as the host drives it: columns, then ten rows every few milliseconds, until `tmax` or until it is stopped. */
function standIn(run: EngineRun, report: (event: EngineEvent) => void) {
  const { tmax } = run.solver as { tmax: number };
  let next = 0;
  const timer = setInterval(() => {
    if (!next) report({ kind: 'columns', columns: ['a', 'b'] });
    const rows = new Float64Array(30);
    for (let i = 0; i < 10; i++, next++) rows.set([next / 100, Math.sin(next), Math.cos(next)], 3 * i);
    report({ kind: 'rows', rows });
    if (next / 100 >= tmax) { clearInterval(timer); report({ kind: 'exit', status: 0 }); }
  }, 2);
  return { stop: () => clearInterval(timer) };
}
/** A study of a case no solver has been given: its solver file names it, and it is opened only when asked for. */
const study = (tmax: number) => async () => {
  const name = `${crypto.randomUUID()}.case.msgpack`;
  return { solver: { tmax, system_model_file: name }, files: [{ name, open: () => new Blob(['{}']) }], columns: ['a', 'b'] };
};
conformance('GridKit in the page', {
  async connect() {
    const { port1, port2 } = new MessageChannel();
    serve(async (_options, report) => wasmBackend({ recording: async () => ({ file: memory(), remove: async () => {} }), launch: standIn, info: { ...testInfo, revision: 'test' } }, report), port2);
    return client(port1, {});
  },
  quick: study(1),
  long: study(Infinity),
}, 10_000);
