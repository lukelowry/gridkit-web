import { testDocument } from '../../../formats/test/inputs.js';
import { settled } from 'svelte';
import { caseReader, studyFormat, branch, type SolverFile } from 'formats';
import {
  answerRequests, openReader, serveReader, SolverError, type Answering, type Progress, type ResultReader, type RowsQuery, type RunState,
  type RunUpdate, type Solver,
} from 'solver';
import { openTestCase, parseCase, testChoice } from '../../test/cases.js';
import { recordedValue } from '../results/values.svelte.js';
import { testModels } from '../../../formats/test/models.js';
import { testSolver } from '../../../solver/test/solver.js';
import { MemoryTileFolder } from '../../test/tiles.js';
import { loadTestLatkit } from '../../test/latkit.js';
import { memoryRowFile } from '../../test/row-file.js';
import { afterEach, beforeAll, beforeEach, expect, it, vi, type MockInstance } from 'vitest';
import { load, type Data, type Source, type View } from 'latkit';
import ieee39 from '../../../../library/cases/IEEE39/IEEE39.case.json';
import wecc240 from '../../../../library/cases/WECC240/WECC240.case.json';
import { originOf, sampledName } from '../domain/signals.js';
import { wantedOutputs } from '../network/fields.js';
import { referenceField } from '../domain/measure.js';
import { Connection } from '../connection.svelte.js';
import { type ResultsCommand } from '../results/protocol.js';
import { ResultHost, transferOf } from '../results/worker.js';
import { Simulation } from './simulation.svelte.js';
import { studyInput } from '../study/inputs.js';
import { selectedFiles } from 'library';

import { defaultMonitorOptions, groupTable, type MonitorOptions } from '../plot/plot.js';
import { defaultResultPolicy } from '../results/result-policy.js';
import { openTileFolder, RunTiles } from '../results/tiles.js';
import { recordingName, referenceName } from './sampled.js';
import type { InitialState, RunRequest } from '../study/prepare.js';
import { RunSession } from './run.svelte.js';
import type { OpenCase } from '../case/open.svelte.js';

const runDataset = recordingName(0), referenceDataset = referenceName(runDataset);
function target(client: Solver) {
  const connection = new Connection(async () => client);
  connection.value = client;
  return { connection, choice: testChoice };
}

const workers: { reader?: ResultReader } = {};
vi.mock('latkit', async importOriginal => {
  const actual = await importOriginal<typeof import('latkit')>();
  return { ...actual, load: vi.fn(actual.load) };
});
let memory = new MemoryTileFolder();
vi.mock('../results/tiles.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../results/tiles.js')>();
  return { ...actual, openTileFolder: vi.fn(async () => memory) };
});
// Exercise the real facade, host and the exchange between them, including transferable detachment.
class WorkerStub {
  onmessage?: (event: { data: unknown }) => void;
  host = new ResultHost(port => workers.reader ?? openReader(port), async () => memoryRowFile());
  closed = false;
  #scope: Answering = {
    onmessage: null,
    postMessage: (reply, moved) => { if (!this.closed) this.onmessage?.({ data: structuredClone(reply, moved) }); },
  };
  constructor() {
    answerRequests<ResultsCommand>(this.#scope, async (command, given, moved) => {
      if (command.kind === 'close') { this.terminate(); return null; }
      const value = await this.host.handle(command, given);
      moved.push(...transferOf(value));
      return value;
    });
  }
  postMessage(message: unknown) { void this.#scope.onmessage!({ data: message } as MessageEvent); }
  terminate() { this.closed = true; void this.host.close(); }
}
const resultsWorker = () => new WorkerStub() as unknown as Worker;

beforeAll(loadTestLatkit);
/** What a run's recordings follow, each call its fields by name: the network's `Bus:Vm`, or the plot's. */
let follows: MockInstance<RunTiles['follow']>;
beforeEach(() => { follows = vi.spyOn(RunTiles.prototype, 'follow'); });
/** How many recordings have followed field `name`. */
const recordings = (name: string) =>
  new Set(follows.mock.calls.flatMap(([fields], index) => fields.has(name) ? [follows.mock.contexts[index]] : [])).size;
let cleanup: (() => Promise<void>) | undefined;
const cases: OpenCase[] = [];
/** `value`, IEEE39 by default, open as IEEE39's case file in a worker served in this thread, and closed after the test. */
async function openIeee39(value: unknown = ieee39) {
  const opened = await openTestCase(value, 'IEEE39.case.msgpack');
  cases.push(opened);
  return opened;
}
/** IEEE39's `study`, from `initial` or what the case holds, as `opened` or a case opened for it. */
const ieee39Run = async (study: SolverFile = studyFormat.create(), initial: InitialState | null = null, opened?: OpenCase): Promise<RunRequest> =>
  ({ opened: opened ?? await openIeee39(), casePath: 'IEEE39.case.msgpack', initial, study, wanted: () => [] });
afterEach(async () => {
  await cleanup?.(); cleanup = undefined; vi.restoreAllMocks(); vi.unstubAllGlobals();
  for (const opened of cases.splice(0)) opened.close();
  memory = new MemoryTileFolder();
});
const carried = { basis: 'value', band: null, speed: 1 } as const;
const referenceOf = (run: { sources: readonly Source[] }) => run.sources.find(source => source.name === referenceDataset) as Data;

function submit(name: string, level: number, ready = Promise.resolve()) {
  const start = vi.fn<Solver['start']>(() => ({
    cancel: async () => {}, release: async () => {}, accepted: Promise.resolve(), artifacts: Promise.resolve([]),
    async results() {
      const { port1, port2 } = new MessageChannel();
      serveReader(port1, { close() {}, async rows({ columns, from = 0, count = 2 }) {
        const times = Float64Array.from([0, 1].slice(from, from + count));
        return { state: 'completed', rows: 2, range: [0, 1], samples: { first: from, columns, times,
          values: new Float64Array(times.length * columns.length).fill(level) } };
      } });
      return port2;
    },
    async *updates() {
      await ready;
      if (!level) throw new Error('Unavailable');
      yield { state: 'completed', progress: { rows: 2, range: [0, 1] } };
    },
  }));
  const connection = target({ ...testSolver, start, close() {} }).connection;
  return { choice: { ...testChoice, name, address: name }, connection, start };
}

it.each(['busy', 'cancelled'] as const)('clears dependent verdicts immediately on a %s reference rerun', async code => {
  delete workers.reader;
  const a = submit('A', 1.002), b = submit('B', 1), c = submit('C', 1.00225);
  const simulation = new Simulation(() => [a, b, c], () => defaultResultPolicy, resultsWorker);
  const request = await ieee39Run({ ...studyFormat.create(), tmax: 1, dt_monitor: 1 });
  try {
    const run = simulation.start(request)!;
    await vi.waitFor(() => expect(simulation.run?.plot?.subplots).toHaveLength(3));
    const reference = run.executions[1]!, retained = await memory.named(reference.data);
    run.comparison.configure({ mode: 'validation', reference });
    await vi.waitFor(() => expect(run.comparison.rows.filter(row => row.done)).toHaveLength(2));
    const report = run.comparison.report();
    expect(report.reference).toBe('B');
    expect(report.results[1]).toMatchObject({ solver: 'C', verdict: 'Fail' });
    const release = vi.fn(async () => {});
    b.start.mockImplementationOnce(() => ({
      accepted: Promise.reject(new SolverError(code, 'Cannot start.')),
      async *updates() {}, cancel: async () => {}, results: vi.fn(), release, artifacts: Promise.resolve([]),
    }));
    simulation.start(request, b);
    await vi.waitFor(() => expect(run.busy).toBe(false));
    expect(run.executions[1]?.status.state).toBe(code === 'busy' ? 'failed' : 'cancelled');
    expect(run.reference).not.toBe(reference);
    expect(run.reference.solver.name).toBe('B');
    expect(run.comparison.rows).toEqual([]);
    expect(run.comparison.results.every(r => !r.row)).toBe(true);
    await vi.waitFor(() => expect(retained.removals).toBe(1));
    simulation.start(request, b);
    await vi.waitFor(() => expect(run.comparison.report()).toEqual(report));
    await vi.waitFor(() => expect(retained.removals).toBe(1));
    expect(release).toHaveBeenCalledOnce();
    expect([a, b, c].map(s => s.start.mock.calls.length)).toEqual([1, 3, 1]);
  } finally { simulation.close(); }
});

it.each(['cancelled', 'failed'] as const)('shows only the partial results of a %s rerun', async state => {
  delete workers.reader;
  const target = submit('GridKit', 1);
  const simulation = new Simulation(() => [target], () => defaultResultPolicy, resultsWorker);
  const request = await ieee39Run();
  try {
    const run = simulation.start(request)!;
    await vi.waitFor(() => expect(simulation.run?.plot).toBeDefined());
    const original = run.reference, plot = run.plot;
    let stop!: () => void;
    const stopped = new Promise<void>(resolve => { stop = resolve; }), release = vi.fn(async () => {});
    const start = target.start.getMockImplementation()!;
    target.start.mockImplementationOnce((...args) => ({
      ...start(...args), release,
      artifacts: Promise.resolve([{ name: 'results', file: 'results.csv', write: async () => {} }]),
      async *updates() {
        const progress = { rows: 1, range: [0, 0] as const };
        yield { state: 'running', progress };
        await stopped;
        yield state === 'cancelled' ? { state, progress } : { state, progress, error: { code: 'simulation', message: 'Stopped' } };
      },
    }));
    const next = simulation.start(request, target)!;
    expect(next.reference).not.toBe(original);
    expect(next.plot).toBeUndefined();
    expect(simulation.drawn).toBe(run);
    await vi.waitFor(() => expect(next.plot).toBeDefined());
    expect(next.plot).not.toBe(plot);
    stop();
    await vi.waitFor(() => expect(next.reference.status.state).toBe(state));
    expect(next.reference.artifacts[0]?.name).toBe('results');
    expect(next.plot).toBeDefined();
    expect(release).not.toHaveBeenCalled();
    simulation.close();
    await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
  } finally { simulation.close(); }
});

it('preserves the chosen reference and validation settings across whole-study reruns', async () => {
  delete workers.reader;
  const a = submit('A', 1.25), b = submit('B', 1);
  const simulation = new Simulation(() => [a, b], () => defaultResultPolicy, resultsWorker);
  const request = await ieee39Run({ ...studyFormat.create(), tmax: 1, dt_monitor: 1 });
  try {
    const first = simulation.start(request)!;
    await vi.waitFor(() => expect(first.plot?.subplots).toHaveLength(2));
    first.comparison.configure({ mode: 'validation', reference: first.executions[1]!, tolerance: { absolute: 0.3, relative: 0 } });
    await vi.waitFor(() => expect(first.comparison.results[0]?.verdict).toBe('Pass'));
    const report = first.comparison.report();
    b.start.mockImplementationOnce(() => { throw new Error('Unavailable'); });
    const failed = simulation.start(request)!;
    await vi.waitFor(() => expect(failed.busy).toBe(false));
    expect(simulation.run).toBe(failed);
    simulation.handOver();
    expect(first.closed).toBe(true);
    expect(failed.comparison.results[0]?.verdict).toBe('Failed');
    const retry = simulation.start(request)!;
    expect(simulation.run).toBe(retry);
    expect(retry.comparison.mode).toBe('validation');
    await vi.waitFor(() => expect(retry.comparison.report()).toEqual(report));
  } finally { simulation.close(); }
});

it('replaces only the selected solver and its comparisons for a matching study', async () => {
  delete workers.reader;
  const a = submit('a', 1), b = submit('b', 1.25), c = submit('c', 0.75);
  const simulation = new Simulation(() => [a, b, c], () => defaultResultPolicy, resultsWorker);
  const request = await ieee39Run({ ...studyFormat.create(), tmax: 1, dt_monitor: 1 });
  try {
    const run = simulation.start(request, a)!;
    await vi.waitFor(() => expect(simulation.run?.plot?.subplots).toHaveLength(1));
    const first = run.reference, source = run.plot!.subplots[0]!.source, camera = run.plot!.camera;
    run.seek(0.5);
    expect(simulation.start({ ...request, study: structuredClone(request.study) }, b)).toBe(run);
    await vi.waitFor(() => expect(run.plot?.subplots.map(s => s.solver)).toEqual(['a', 'b']));
    expect(run.plot!.subplots[0]!.source).toBe(source);
    expect(run.reference).toBe(first);
    expect(run.playhead.time).toBe(0.5);
    expect(run.solverNames.get('b')).toBe('b');
    run.comparison.configure({ mode: 'error' });
    await vi.waitFor(() => expect(run.comparison.rows[0]?.stats?.bias).toBe(0.25));
    const pair = run.comparison.rows[0]!;
    const target = { collection: 'buses', class: 'Bus' } as const;
    const pinned = sampledName(run.signals(target).find(f => f.label === 'b Vm')!.id)!;
    run.sample([{ ...target, field: pinned }]);
    expect(simulation.start(request, c)).toBe(run);
    await vi.waitFor(() => expect(run.comparison.rows[1]?.stats?.bias).toBe(-0.25));
    expect(run.comparison.rows[0]).toBe(pair);
    const third = run.executions[2]!, other = run.comparison.rows[1]!;
    const second = run.executions[1]!;
    expect(simulation.start(request, b)).toBe(run);
    expect(run.comparison.rows).toEqual([other]);
    expect(run.outputs.some(o => o.name === pinned)).toBe(false);
    expect(run.executions[1]).not.toBe(second);
    await vi.waitFor(() => expect(run.comparison.rows[0]?.stats?.bias).toBe(0.25));
    expect(run.comparison.rows[1]).toBe(other);
    expect(run.executions).toHaveLength(3);
    expect(run.executions[2]).toBe(third);
    expect(run.executions[1]!.data).not.toBe(second.data);
    await vi.waitFor(() => expect(run.outputs.find(o => o.name === pinned)?.data).toBe(run.executions[1]!.data));
    expect(simulation.start(request, a)).toBe(run);
    await vi.waitFor(() => expect(run.reference).not.toBe(first));
    await vi.waitFor(() => expect(run.comparison.rows.map(row => row.stats?.bias)).toEqual([0.25, -0.25]));
    expect(run.reference).toBe(run.executions[0]);
    expect(run.executions[2]).toBe(third);
    run.comparison.configure({ mode: 'values' });
    await vi.waitFor(() => expect(run.plot?.subplots.map(p => p.solver)).toEqual(['a', 'b', 'c']));
    expect(run.plot!.camera).toBe(camera);
    expect([a, b, c].map(solver => solver.start.mock.calls.length)).toEqual([2, 2, 1]);
    const changed = simulation.start({ ...request, study: { ...request.study, tmax: 2 } }, b)!;
    expect(changed).not.toBe(run);
    expect(changed.executions.map(e => e.solver.address)).toEqual(['b']);
  } finally { simulation.close(); }
});

it('starts another solver during preparation and leaves its successful result available after a peer fails', async () => {
  delete workers.reader;
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  const a = submit('first', 1, delayed), b = submit('second', 2), failed = submit('bad', 0);
  const simulation = new Simulation(() => [a, b, failed], () => defaultResultPolicy, resultsWorker);
  const request = await ieee39Run();
  try {
    const run = simulation.start(request, a)!;
    expect(simulation.start(request, a)).toBeUndefined();
    expect(simulation.start(request, b)).toBe(run);
    await vi.waitFor(() => expect(simulation.run?.plot?.subplots.map(p => p.solver)).toEqual(['second']));
    expect(run.busy).toBe(true);
    expect(simulation.start({ ...request, study: { ...request.study, tmax: 2 } }, failed)).toBeUndefined();
    expect(simulation.start(request, failed)).toBe(run);
    await vi.waitFor(() => expect(run.executions[2]?.error).toContain('Unavailable'));
    release();
    await vi.waitFor(() => expect(run.plot?.subplots.map(p => p.solver)).toEqual(['first', 'second']));
    expect(run.executions[1]!.elapsed).toBeDefined();
    for (const item of [a, b, failed]) expect(item.start).toHaveBeenCalledOnce();
  } finally { release(); simulation.close(); }
});

it('draws the first available solver, adds a late reference, and isolates a failed peer without restarting either', async () => {
  delete workers.reader;
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  const targets = [submit('slow', 1, delayed), submit('fast', 1.25), submit('failed', 0)];
  const run = new RunSession(targets, await ieee39Run({ ...studyFormat.create(), tmax: 1, dt_monitor: 1 }), carried, defaultResultPolicy, resultsWorker);
  try {
    await vi.waitFor(() => expect(run.plot?.subplots.map(plot => plot.solver)).toEqual(['fast']));
    expect(run.reference.solver.name).toBe('slow');
    expect(run.signals({ collection: 'buses', class: 'Bus' })).toEqual([]);
    expect(run.busy).toBe(true);
    expect(run.failed).toBe(false);
    expect(run.error).toContain('failed');
    const camera = run.plot!.camera, source = run.plot!.subplots[0]!.source;
    run.comparison.configure({ mode: 'error' });
    release();
    await vi.waitFor(() => expect(run.comparison.rows[0]?.done).toBe(true));
    expect(run.plot).toBeUndefined();
    expect(run.comparison.rows[0]!.stats).toMatchObject({ maximum: 0.25, bias: 0.25, rmse: 0.25 });
    expect(run.comparison.rows[0]!.verdict).toBe('Fail');
    expect(run.comparison.report().tolerance).toEqual({ absolute: 1e-5, relative: 1e-3 });
    run.comparison.configure({ tolerance: { absolute: 0.3, relative: 0 } });
    await vi.waitFor(() => expect(run.comparison.rows[0]?.verdict).toBe('Pass'));
    expect(run.comparison.report().results.map(row => row.verdict)).toEqual(['Pass', 'Failed']);
    await vi.waitFor(() => expect(run.comparison.plot?.subplots).toHaveLength(1));
    const row = run.comparison.rows[0]!;
    const target = { collection: 'buses', class: 'Bus' } as const;
    const stats = row.stats!;
    for (const [data, incomplete] of [
      [{ first: 0.01 }, 'Recording starts late.'],
      [{ through: 0.99 }, 'Recording ends early.'],
      [{ issue: 'gap' }, 'Missing recording intervals.'],
      [{ missing: 1 }, 'Missing signal values.'],
      [{ issue: 'insufficient' }, 'Too few samples to compare a continuous interval.'],
    ] as const) {
      row.stats = { ...stats, ...data };
      expect(run.comparison.report().results[0]).toMatchObject({ verdict: 'Incomplete', incomplete });
    }
    row.stats = { ...stats, comparedSeconds: 0.98, excludedSeconds: 0.02 };
    expect(run.comparison.report().results[0]).toMatchObject({ verdict: 'Pass', comparedSeconds: 0.98, excludedSeconds: 0.02 });
    row.stats = stats;
    const fields = run.signals(target);
    const from = (label: string) => sampledName(fields.find(f => f.label === label)!.id)!;
    const name = row.quantity.output, signed = from('Signed error (fast vs. slow, ' + name + ')');
    expect(fields.filter(f => f.label.startsWith('Signed error (') && f.label.endsWith(', ' + name + ')'))).toHaveLength(1);
    const pinned = from('fast ' + name);
    const reads = [signed, pinned].map(field => ({ ...target, field }));
    expect(wantedOutputs(reads, 'failed')).toEqual([]);
    expect(wantedOutputs(reads, 'fast')).toEqual([{ ...target, output: name }]);
    expect(originOf(signed)?.solver).toBe('fast');
    run.sample(reads);
    run.showValues(target, null, [signed, pinned]);
    await vi.waitFor(() => expect(run.outputs.map(o => o.data)).toEqual([row.data, run.executions[1]!.data]));
    await vi.waitFor(() => expect(run.values?.outputs).toContain(signed));
    const id = row.channels[0]!.element.id;
    expect(recordedValue(run.values!, id, run.values!.outputs.indexOf(signed))).toBe(0.25);
    expect(recordedValue(run.values!, id, run.values!.outputs.indexOf(pinned))).toBe(1.25);
    expect(run.comparison.active).toHaveLength(1);
    run.configureMonitor({ ...defaultMonitorOptions, display: 'range' });
    run.comparison.configure({ measure: 'margin' });
    await vi.waitFor(() => expect(run.comparison.plot?.subplots[0]?.groups).toHaveLength(1));
    const firstMargin = run.comparison.plot!.y!;
    expect(await run.comparison.plot!.subplots[0]!.valueAt(firstMargin, firstMargin.channels[0]!.element, 1,
      new AbortController().signal)).toBeCloseTo(-0.05);
    run.comparison.configure({ tolerance: { absolute: 0.2, relative: 0 } });
    await vi.waitFor(() => expect(run.comparison.plot?.y).toBe(row.project('margin')));
    expect(run.comparison.plot!.y!.key).not.toBe(firstMargin.key);
    expect(run.comparison.rows[0]).toBe(row);
    await vi.waitFor(() => expect(row.verdict).toBe('Fail'));
    run.configureMonitor(defaultMonitorOptions);
    run.comparison.configure({ mode: 'validation' });
    expect(run.comparison.rows[0]).toBe(row);
    run.comparison.configure({ reference: run.executions[1]! });
    await vi.waitFor(() => expect(run.comparison.rows[0]?.stats?.bias).toBe(-0.25));
    expect(run.reference.solver.name).toBe('fast');
    expect(run.comparison.plot).toBeUndefined();
    run.comparison.configure({ mode: 'values' });
    expect(run.comparison.active).toEqual([row]);
    expect(run.outputs.find(o => o.name === signed)?.data).toBe(row.data);
    run.sample([]);
    run.showValues(null);
    expect(run.comparison.active).toHaveLength(0);
    await vi.waitFor(() => expect(run.plot?.subplots.map(plot => plot.solver)).toEqual(['slow', 'fast']));
    expect(run.plot!.subplots[1]!.source).toBe(source);
    expect(run.plot!.camera).toBe(camera);
    const [slow, fast] = run.plot!.subplots.map(p => ({ sources: [p.source], camera: { x: [0, 1], y: null } } as unknown as View));
    const network = { sources: [source], camera: { center: [0, 0] } } as unknown as View;
    for (const view of [network, fast!, slow!]) run.playhead.attach(view);
    expect(run.plotViews).toEqual([slow, fast]);
    run.viewport({ x: [0.1, 0.5], y: [1, 2] }, source);
    expect(slow!.camera).toMatchObject({ x: [0.1, 0.5], y: [1, 2] });
    expect(network.camera).toEqual({ center: [0, 0] });
    for (const { start } of targets) expect(start).toHaveBeenCalledOnce();
  } finally { release(); run.close(); }
});

it('starts a ready peer during a pending connection and replaces a rejected reference', async () => {
  const { simulation, opened, study, advance, solver } = await setup(ieee39);
  advance(200, 2, 1, 'completed');
  await vi.waitFor(() => expect(simulation.busy).toBe(false));
  let reject!: (error: Error) => void;
  const pending = new Connection<Solver>(() => new Promise((_, fail) => { reject = fail; }));
  const first = { choice: { ...testChoice, address: 'offline' }, connection: pending };
  const second = { choice: testChoice, connection: solver };
  const start = vi.spyOn(solver.value!, 'start');
  const submitted = new Simulation(() => [first, second], () => defaultResultPolicy, resultsWorker);
  try {
    const run = submitted.start(await ieee39Run(study, null, opened))!;
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    expect(pending.pending).toBe(true);
    reject(new Error('No connection'));
    await vi.waitFor(() => expect(run.reference).toBe(run.executions[1]));
    expect(run.executions[0]!.error).toContain('No connection');
    expect(run.failed).toBe(false);
  } finally {
    submitted.close();
    pending.dispose();
  }
});

it('reports recording selection failures before starting the solver or renderer', async () => {
  vi.spyOn(caseReader, 'monitors').mockImplementationOnce(() => { throw new Error('Invalid recording selection'); });
  const start = vi.fn(() => { throw new Error('Unexpected solver start'); });
  const run = new RunSession([target({ ...testSolver, start, close() {} })], await ieee39Run(), carried, defaultResultPolicy, resultsWorker);
  try {
    await vi.waitFor(() => expect(run.error).toBe('Invalid recording selection'));
    expect(run.failed).toBe(true);
    expect(run.busy).toBe(false);
    expect(start).not.toHaveBeenCalled();
  } finally { run.close(); }
});

it('skips solver submission when the run closes during recording selection', async () => {
  const start = vi.fn(() => { throw new Error('Unexpected solver start'); });
  const request = await ieee39Run();
  const recording = vi.spyOn(request.opened, 'monitors');
  const run = new RunSession([target({ ...testSolver, start, close() {} })], request, carried, defaultResultPolicy, resultsWorker);
  expect(recording).toHaveBeenCalledOnce();
  run.close();
  await recording.mock.results[0]!.value;
  await settled();
  expect(run.error).toBe('');
  expect(run.busy).toBe(false);
  expect(start).not.toHaveBeenCalled();
});

it('reports a lost connection without cancelling the remote simulation', async () => {
  const cancel = vi.fn(async () => {});
  const client: Solver = { ...testSolver, close() {}, start: () => ({ cancel, results: async () => new MessageChannel().port1, release: async () => {}, accepted: Promise.resolve(), artifacts: Promise.resolve([]),
    async *updates() { yield { state: 'running', progress: null }; throw new Error('Failed to fetch'); } }) };
  const run = new RunSession([target(client)], await ieee39Run(), carried, defaultResultPolicy, resultsWorker);
  try {
    await vi.waitFor(() => expect(run.failed).toBe(true));
    expect(run.error).toBe('Failed to fetch');
    expect(run.busy).toBe(false);
    expect(cancel).not.toHaveBeenCalled();
  } finally { run.close(); }
});

it('refreshes the solver metadata after a schema change and leaves the rejected study for the user to retry', async () => {
  const staleStart = vi.fn<Solver['start']>(() => ({
    cancel: async () => {}, results: async () => new MessageChannel().port1, release: async () => {}, accepted: Promise.resolve(), artifacts: Promise.resolve([]),
    async *updates() { throw new SolverError('schema_changed', 'The solver manifest changed.'); },
  }));
  const stale: Solver = { ...testSolver, start: staleStart, close: vi.fn() };
  const fresh: Solver = { ...stale, start: vi.fn(), close: vi.fn() };
  const open = vi.fn<() => Promise<Solver>>().mockResolvedValueOnce(stale).mockResolvedValueOnce(fresh);
  const connection = new Connection(open, client => client.close());
  await connection.connect();
  const simulation = new Simulation(() => [{ connection, choice: testChoice }], () => defaultResultPolicy, resultsWorker);
  try {
    simulation.start(await ieee39Run());
    await vi.waitFor(() => expect(connection.value).toBe(fresh));
    expect(simulation.run?.failed).toBe(true);
    expect(simulation.run?.error).toBe('The solver manifest changed.');
    expect(stale.close).toHaveBeenCalledOnce();
    expect(staleStart).toHaveBeenCalledOnce();
    expect(fresh.start).not.toHaveBeenCalled();
  } finally { simulation.close(); connection.dispose(); }
});

it('runs a solver file that names its case and the state it starts from, and offers its solver both', async () => {
  const state = studyInput('state', selectedFiles([new File([Uint8Array.of(0x80)], 'a.state.msgpack')]), 'a.state.msgpack');
  await state.inspect(async () => ({ digest: 'a'.repeat(64), size: 1, value: true }), new AbortController().signal);
  const start = vi.fn<Solver['start']>(() => { throw new Error('Nothing runs here.'); });
  const run = new RunSession([target({ ...testSolver, start, close() {} })],
    await ieee39Run({ ...studyFormat.create({ case: 'IEEE39.case.msgpack', state: state.reference }), tmax: 3 }, { file: state, offline: [] }),
    carried, defaultResultPolicy, resultsWorker);
  try {
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    const [solver, files] = start.mock.calls[0]!, name = state.solverFile().name;
    expect(files.map(file => file.name)).toEqual([expect.stringMatching(/\.case\.msgpack$/), name]);
    expect(name).toMatch(/^[0-9a-f]{64}\.state\.msgpack$/);
    expect(new Uint8Array(await (await files[1]!.open()).arrayBuffer())).toEqual(Uint8Array.of(0x80));
    expect(solver).toMatchObject({ tmax: 3, system_model_file: files[0]!.name, state_file: name });
  } finally { run.close(); }
});

function inbox<T>(signal: AbortSignal) {
  const queue: T[] = [];
  let waiting: ((value: T | undefined) => void) | undefined;
  return {
    send(value: T) {
      if (signal.aborted) return;
      if (waiting) { const wake = waiting; waiting = undefined; wake(value); }
      else queue.push(value);
    },
    async *[Symbol.asyncIterator]() {
      const stop = () => waiting?.(undefined);
      signal.addEventListener('abort', stop, { once: true });
      try {
        while (!signal.aborted) {
          const value = queue.shift() ?? await new Promise<T | undefined>(resolve => { waiting = resolve; });
          if (value === undefined || signal.aborted) return;
          yield value;
        }
      } finally { signal.removeEventListener('abort', stop); }
    },
  };
}

async function setup(fixture: unknown, study: SolverFile = { ...studyFormat.create(), tmax: 20 }) {
  vi.stubGlobal('requestAnimationFrame', () => 1); vi.stubGlobal('cancelAnimationFrame', () => {});
  let now = 0, value = 1, state: RunState = 'running';
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const opened = await openIeee39(fixture);
  // What the run has recorded: a row per time, each column's value there, and those waiting for more.
  const times: number[] = [], values: number[] = [], waiting = new Set<() => void>();
  const grown = (signal: AbortSignal, done: () => boolean) => new Promise<void>((resolve, reject) => {
    if (done()) { resolve(); return; }
    const wake = () => { if (done()) { waiting.delete(wake); resolve(); } };
    waiting.add(wake);
    signal.addEventListener('abort', () => { waiting.delete(wake); reject(signal.reason); }, { once: true });
  });
  const ended = () => state !== 'running';
  const revision = () => ({ rows: times.length, state, range: [times[0]!, times.at(-1)!] as const });
  const rows = vi.fn(async (query: RowsQuery, signal: AbortSignal) => {
    const from = query.at === undefined ? query.from ?? 0 : Math.max(0, times.findLastIndex(time => time <= query.at!)), width = query.columns.length;
    if (query.wait) await grown(signal, () => times.length > from || ended());
    const count = Math.min(query.count || Infinity, times.length - from);
    return { ...revision(), samples: { first: from, columns: query.columns, times: Float64Array.from(times.slice(from, from + count)),
      values: Float64Array.from({ length: count * width }, (_, index) => values[from + Math.floor(index / width)]!) } };
  });
  workers.reader = { rows, close() {} };
  let progress: Progress;
  let watch: ReturnType<typeof inbox<RunUpdate>>;
  const client: Solver = {
    ...testSolver,
    start: () => ({ cancel: async () => {},
      results: async () => new MessageChannel().port1, release: async () => {}, accepted: Promise.resolve(), artifacts: Promise.resolve([]),
      async *updates(signal) { watch = inbox(signal!); yield { state: state === 'completed' ? 'completed' : 'running', progress }; yield* watch; },
    }),
    close() {},
  };
  const solver = new Connection(async () => client);
  await solver.connect();
  const simulation = new Simulation(() => [{ connection: solver, choice: testChoice }], () => defaultResultPolicy, resultsWorker);
  const start = (samples = [0, 1], initial: 'running' | 'completed' = 'running', level = 1) => {
    state = initial; value = level;
    times.splice(0, times.length, ...samples);
    values.splice(0, values.length, ...samples.map(() => level));
    progress = { rows: times.length, range: [times[0]!, times.at(-1)!] };
    return simulation.start({ opened, casePath: 'IEEE39.case.msgpack', initial: null, study, wanted: () => [] })!;
  };
  start();
  cleanup = async () => { simulation.close(); };
  await vi.waitFor(() => expect(simulation.run!.plot).toBeDefined());
  // Individual traces already recorded the network field. An overview needs only the group until the network asks.
  expect(recordings('Bus:Vm')).toBe(simulation.run!.plot!.subplots[0]!.groups ? 0 : 1);
  expect(simulation.run!.outputs).toEqual([]);
  simulation.run!.sample([{ collection: 'buses', field: 'Vm~change' }]);
  simulation.run!.draw(true, true);
  function append(next: number) {
    times.push(next); values.push(value);
    for (const wake of [...waiting]) wake();
  }
  return {
    simulation, opened, study, start, rows, solver, append, rowsCalls: () => rows.mock.calls.length,
    advance(time: number, next: number, nextValue = value, nextState: RunUpdate['state'] & RunState = 'running') {
      now = time; value = nextValue; state = nextState;
      append(next);
      progress = { rows: times.length, range: [0, next] };
      watch.send(nextState === 'failed' ? { state: nextState, progress, error: { code: 'test', message: 'Stopped' } } : { state: nextState, progress } as RunUpdate);
    },
    restart() { study.tmax = 5; start([0, 1], 'completed'); },
  };
}

it('clears playback and downloads when the new state cannot be read', async () => {
  const { simulation, opened, study, advance } = await setup(ieee39);
  const previous = simulation.run!;
  advance(200, 2, 1, 'completed');
  await vi.waitFor(() => expect(previous.playhead.time).toBe(2));
  const broken = studyInput('state', selectedFiles([]), 'missing.state.msgpack');
  simulation.start(await ieee39Run({ ...study, state_file: broken.reference }, { file: broken, offline: [] }, opened));
  await vi.waitFor(() => expect(simulation.run?.error).toBeTruthy());
  expect(simulation.busy).toBe(false);
  simulation.handOver();
  expect(previous.closed).toBe(true);
  expect(simulation.run?.recorded).toBe(false);
  expect(simulation.run?.playhead.time).toBe(0);
  expect(simulation.run?.reference.artifacts).toEqual([]);
});

it('leaves the failed submission current when the solver rejects it', async () => {
  const { simulation, opened, study, advance, solver } = await setup(ieee39);
  const previous = simulation.run!;
  advance(200, 2, 1, 'completed');
  await vi.waitFor(() => expect(previous.playhead.time).toBe(2));
  const results = vi.fn();
  solver.value!.start = () => ({
    release: async () => {}, accepted: Promise.reject(new SolverError('unsupported_case', 'This solver cannot simulate this case.')),
    async *updates() {}, cancel: async () => {}, results, artifacts: Promise.resolve([]),
  });
  simulation.start(await ieee39Run(study, null, opened));
  await vi.waitFor(() => expect(simulation.run?.error).toBe('This solver cannot simulate this case.'));
  expect(results).not.toHaveBeenCalled();
  expect(simulation.busy).toBe(false);
  simulation.handOver();
  expect(previous.closed).toBe(true);
  expect(simulation.run?.recorded).toBe(false);
  expect(simulation.run?.playhead.time).toBe(0);
  expect(simulation.run?.reference.artifacts).toEqual([]);
});

it('clears the plot and clock, and leaves the network on the replaced run until the new one has a sample to draw', async () => {
  const { simulation, advance, start, rows } = await setup(ieee39);
  const previous = simulation.run!;
  advance(200, 2, 1, 'completed');
  await vi.waitFor(() => expect(previous.playhead.time).toBe(2));
  expect(simulation.run).toBe(previous);

  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const read = rows.getMockImplementation()!;
  const firstRead = rows.mock.calls.length;
  rows.mockImplementation(async (query, signal) => {
    await blocked;
    return read(query, signal);
  });

  previous.playhead.play();
  const next = start([0], 'completed', 0);
  next.draw(true, true);
  next.sample([{ collection: 'buses', field: 'Vm' }]);
  await vi.waitFor(() => expect(next.recorded).toBe(true));
  // Both views wait on the one read of the run's recording.
  await vi.waitFor(() => expect(rows.mock.calls.length).toBeGreaterThan(firstRead));
  expect(next.busy).toBe(false);
  expect([next.plot, next.outputs]).toEqual([undefined, []]);
  expect(simulation.run).toBe(next);
  simulation.handOver();
  expect([simulation.drawn, previous.closed, previous.playhead.playing]).toEqual([previous, false, false]);
  expect(previous.outputs).toHaveLength(1);
  expect(next.playhead.time).toBe(0);
  release();
  await vi.waitFor(() => expect(next.plot).toBeDefined());
  await vi.waitFor(() => expect(next.networkReady).toBe(true));
  expect(simulation.drawn).toBe(next);
  simulation.handOver();
  expect(previous.closed).toBe(true);
  expect(next.range).toEqual([0, 0]);
  expect(next.outputs).toEqual([{ table: 'Bus', output: 'Vm', name: 'Vm', data: runDataset }]);
  expect(referenceOf(next).describe().tables).toEqual([]);
  expect(rows.mock.calls.slice(firstRead).some(([query]) => query.count === 1)).toBe(false);
  expect(next.plot).toBeDefined();
});

it('clears State values while the new run reads the visible class', async () => {
  const { simulation, advance, start, rows } = await setup(ieee39);
  const previous = simulation.run!, target = { collection: 'buses', class: 'Bus' } as const;
  previous.showValues(target);
  advance(200, 2, 1, 'completed');
  await vi.waitFor(() => expect(previous.values?.at).toBe(2));
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const read = rows.getMockImplementation()!;
  rows.mockImplementation(async (query, signal) => { if (query.at !== undefined) await blocked; return read(query, signal); });
  const next = start([0], 'completed', 0);
  next.showValues(target);
  next.draw(false, false);
  await vi.waitFor(() => expect(next.recorded).toBe(true));
  expect(simulation.run?.values).toBeNull();
  release();
  await vi.waitFor(() => expect(next.values?.at).toBe(0));
  expect(recordedValue(next.values!, simulationRow(next), 0)).toBe(0);
});

it('releases old recordings even when a rerun fails and keeps the selected signal for retry', async () => {
  const { simulation, advance, start, rows } = await setup(ieee39);
  const previous = simulation.run!;
  const angle = previous.quantities.find(quantity => quantity.output === 'Va')!;
  previous.trace.selectAxes({ y: angle });
  await vi.waitFor(() => expect(previous.plot?.y).toBe(angle));
  advance(200, 2, 1, 'completed');
  await vi.waitFor(() => expect(previous.playhead.time).toBe(2));
  const retained = await memory.named(runDataset);

  rows.mockRejectedValueOnce(new Error('Unable to read the replacement.'));
  const broken = start([0], 'completed');
  await vi.waitFor(() => expect(broken.error).toContain('Unable to read the replacement.'));
  expect(simulation.run).toBe(broken);
  simulation.handOver();
  await vi.waitFor(() => expect(retained.removals).toBe(1));

  const retry = start([0], 'completed');
  await vi.waitFor(() => expect(retry.plot?.y!.key).toBe(angle.key));
  await vi.waitFor(() => expect(retained.removals).toBe(1));
});

it('follows committed samples ahead of status, keeping manual seeks until follow resumes', async () => {
  const study = studyFormat.create();
  delete study.tmax;
  const { simulation, append, advance } = await setup(ieee39, study);
  const run = simulation.run!;
  await vi.waitFor(() => expect(run.playhead.time).toBe(1));
  // The recording reader can finish a batch before the next status notification.
  append(2);
  await vi.waitFor(() => expect(run.playhead.time).toBe(2));
  expect(run.timeline).toEqual([0, 2]);
  run.draw(false, false);
  expect(run.playhead.time).toBe(2);
  run.draw(true, true);
  run.seek(0.5);
  append(3);
  await vi.waitFor(() => expect(run.range[1]).toBe(3));
  expect(run.playhead.time).toBe(0.5);
  run.follow();
  expect(run.playhead.time).toBe(3);
  advance(200, 4, 1, 'completed');
  await vi.waitFor(() => expect(run.playhead.time).toBe(4));
});

for (const fixture of [ieee39, wecc240]) {
  for (const terminal of ['completed', 'cancelled', 'failed'] as const) it(`${fixture.header.case_name}: fixes the submitted timeline through ${terminal} and the next run`, async () => {
    const { simulation, study, advance, restart } = await setup(fixture);
    const camera = simulation.run!.plot!.camera;
    expect(camera.x).toEqual([0, 20]);
    expect(simulation.run!.range).toEqual([0, 1]);
    study.tmax = 99;

    advance(150, 3);
    await vi.waitFor(() => expect(simulation.run!.range[1]).toBe(3));
    expect(simulation.run!.plot!.camera).toBe(camera);
    expect(simulation.run!.timeline).toEqual([0, 20]);

    advance(175, 4, 2, terminal);
    await vi.waitFor(() => expect(simulation.run!.range[1]).toBe(4));
    // The run's end commands no camera either: latkit fits the values it drew.
    expect(simulation.run!.plot!.camera).toBe(camera);
    expect(simulation.run!.busy).toBe(false);
    expect(simulation.run!.plot!.camera.x).toEqual([0, 20]);
    expect(simulation.run!.range).toEqual([0, 4]);
    simulation.run!.fit();
    expect(simulation.run!.plot!.camera.x).toEqual([0, 20]);

    restart();
    await vi.waitFor(() => expect(simulation.run?.plot?.camera.x).toEqual([0, 5]));
    expect(simulation.run!.timeline).toEqual([0, 5]);
  });

  it(`${fixture.header.case_name}: records the whole run, so showing any time asks the solver nothing`, async () => {
    const { simulation, advance, rowsCalls } = await setup(fixture);
    const run = simulation.run!;
    await vi.waitFor(() => expect(run.outputs).toEqual([{ table: 'Bus', output: 'Vm', name: 'Vm', data: runDataset }]));
    advance(100, 2); advance(200, 3, 1, 'completed');
    await vi.waitFor(() => expect(run.range[1]).toBe(3));
    const recorded = await (await memory.named(runDataset)).data();
    expect(run.playhead.time).toBe(3);
    await vi.waitFor(() => expect(run.busy).toBe(false));
    const asked = rowsCalls();
    // Back and forth over everything recorded: every time shows at once.
    for (const time of [0.5, 2.5, 0, 3, 1, 99, -5]) {
      run.seek(time);
      expect(run.playhead.time).toBe(Math.max(0, Math.min(3, time)));
    }
    await settled();
    expect(rowsCalls()).toBe(asked);
    try {
      expect(recorded.describe().span).toEqual([0, 3]);
      expect(recorded.get('Bus', simulationRow(run), 'Vm', { at: 2 })).toBe(1);
    } finally { recorded.destroy(); }
    expect(run.live).toBe(false);
  });

  it(`${fixture.header.case_name}: measures the network from any recorded time by reading one row, recording nothing again`, async () => {
    const { simulation, advance, rows } = await setup(fixture);
    const run = simulation.run!, id = simulationRow(run), from = referenceField('Vm');
    // Without a reference, deviations are measured from the first row.
    await vi.waitFor(() => expect(referenceOf(run).get('Bus', id, from)).toBe(1));
    advance(100, 2, 3);
    await vi.waitFor(() => expect(run.range[1]).toBe(2));
    const installed = run.outputs;
    // A style edit publishes a fresh plan with the same sampled fields.
    run.sample([{ collection: 'buses', field: 'Vm~change' }]);
    expect(run.outputs).toBe(installed);
    expect(recordings('Bus:Vm')).toBe(1);
    run.trace.measure('change', 2);
    await vi.waitFor(() => expect(referenceOf(run).get('Bus', id, from)).toBe(3));
    expect(run.outputs).toBe(installed);
    expect(rows.mock.calls.map(([query]) => query)).toContainEqual(expect.objectContaining({ at: 2, count: 1 }));
    run.trace.measure('change', null);
    await vi.waitFor(() => expect(referenceOf(run).get('Bus', id, from)).toBe(1));
    expect(recordings('Bus:Vm')).toBe(1);
  });

  it(`${fixture.header.case_name}: preserves manual framing, leaves the values to latkit's fit, and keeps each choice it recorded`, async () => {
    const { simulation, study, advance, rows } = await setup(fixture);
    const run = simulation.run!, camera = run.plot!.camera, tiles = run.plot!.subplots[0]!.source;
    // Streaming adds samples and never commands the camera: latkit fits the values in view.
    expect(camera.y).toBeNull();
    advance(50, 2, 2);
    await vi.waitFor(() => expect(run.range[1]).toBe(2));
    advance(150, 3, 2);
    await vi.waitFor(() => expect(run.range[1]).toBe(3));
    expect(run.plot!.camera).toBe(camera);
    expect(run.plot!.camera.x).toEqual([0, 20]);

    // A gesture's camera is remembered for a plot drawn again: it commands nothing, and latkit fetches what the window shows.
    run.viewport({ x: [0, 20], y: [0.9, 1.1] });
    advance(500, 5, 3);
    await vi.waitFor(() => expect(run.range[1]).toBe(5));
    expect(run.plotOpening).toEqual({ x: [0, 20], y: [0.9, 1.1] });
    run.viewport({ x: [1, 2], y: [0.8, 1.2] });
    run.seek(99);
    expect(run.playhead.time).toBe(5);
    run.follow();
    expect(run.live).toBe(true);
    expect(run.plot!.camera).toBe(camera);
    expect(run.plot!.subplots[0]!.source).toBe(tiles);
    expect(run.plotOpening).toEqual({ x: [1, 2], y: [0.8, 1.2] });

    const angle = run.quantities.find(quantity => quantity.output === 'Va')!;
    run.trace.selectAxes({ y: angle });
    await vi.waitFor(() => expect(run.plot!.y).toBe(angle));
    // A quantity is a field of the case table of the run's one recording: the view goes on drawing the same source.
    expect(run.plot!.subplots[0]!.source).toBe(tiles);
    expect(run.plot!.subplots[0]!.tables).toEqual(['Bus']);
    expect(recordings('Bus:Va')).toBe(1);
    // A new quantity unpins the values, keeping the times.
    expect(run.plot!.camera).toMatchObject({ x: [1, 2], y: null });
    run.fit();
    expect(run.plot!.camera.x).toEqual([0, 20]);

    // A measure of a quantity's series reads their values at the reference, and refits its values, keeping its times; an angle
    // has no percent.
    run.trace.measure('percent', 1);
    await vi.waitFor(() => expect(run.plot).toMatchObject({ basis: 'percent', reference: 1, canFillToZero: false }));
    expect(run.plot!.camera).toMatchObject({ x: [0, 20], y: null });
    run.trace.selectAxes({ y: run.quantities.find(quantity => quantity.output === 'Vm')! });
    expect(run.trace.basis).toBe('percent');
    run.trace.selectAxes({ y: angle });
    expect(run.trace.basis).toBe('change');
    await vi.waitFor(() => expect(run.plot).toMatchObject({ y: angle, basis: 'change', canFillToZero: false }));
    // What the network's scene reads installs each output it names, once its field of the run's one recording reaches the time
    // shown and its reference is read; every measure of it reads that. A finished field stays in the recording even after its reference goes.
    const network = await memory.named(runDataset), sources = run.sources;
    run.sample([{ collection: 'buses', field: 'Va~change' }]);
    await vi.waitFor(() => expect(run.outputs).toEqual([{ table: 'Bus', output: 'Va', name: 'Va', data: runDataset }]));
    expect(referenceOf(run).describe().tables[0]!.fields.map(field => field.name)).toEqual([referenceField('Va')]);
    expect(run.sources.map(source => source.name)).toEqual([runDataset, referenceDataset, 'switching']);
    expect(run.sources).toEqual(sources);
    run.sample([{ collection: 'buses', field: 'Vm' }]);
    await vi.waitFor(() => expect(run.outputs).toEqual([{ table: 'Bus', output: 'Vm', name: 'Vm', data: runDataset }]));
    expect([recordings('Bus:Vm'), recordings('Bus:Va'), network.removals]).toEqual([1, 1, 0]);
    // Every measure of the series reads the one field they record, and the network's reference: nothing of the run is read again
    // but each output's value at the reference.
    const asked = rows.mock.calls.length;
    run.trace.measure('value', null);
    await vi.waitFor(() => expect(run.plot).toMatchObject({ y: angle, basis: 'value', subplots: [{ source: tiles }], canFillToZero: true }));
    expect(rows.mock.calls.slice(asked).every(([query]) => query.count === 1)).toBe(true);
    // The network and the plot draw one recording.
    expect(memory.directories).toHaveLength(1);

    // The submitted output interval sets what is held, even after settings are edited.
    study.dt_monitor = 1;
    expect(run.timeline).toEqual([0, 20]);
  });
}

it('keeps the plot and its camera when only the reference of a plain value moves, and measures a change of its series from the network\'s reference', async () => {
  const { simulation, rows } = await setup(ieee39);
  const run = simulation.run!, plot = run.plot!, id = simulationRow(run);
  const before = follows.mock.calls.length;
  run.trace.measure('value', 1);
  expect(run.trace.reference).toBe(1);
  expect(run.plot).toBe(plot);
  // The network reads what its scene does at the new reference: one row of the run.
  await vi.waitFor(() => expect(run.networkReady).toBe(true));
  expect(rows.mock.calls.map(([query]) => query)).toContainEqual(expect.objectContaining({ at: 1, count: 1 }));
  const asked = rows.mock.calls.length;
  run.trace.measure('change', 1);
  await vi.waitFor(() => expect(run.plot).toMatchObject({ basis: 'change', reference: 1, subplots: [{ source: plot.subplots[0]!.source, from: plot.subplots[0]!.from, tables: plot.subplots[0]!.tables }] }));
  // The series are the field the network reads, as the run records them, measured from the reference it read: nothing of the
  // run is read again, and the recording follows what it did.
  expect(rows.mock.calls.length).toBe(asked);
  expect(follows.mock.calls.length).toBe(before);
  expect(plot.subplots[0]!.from!.get('Bus', id, referenceField('Vm'))).toBe(1);
});

it('draws a quantity against another of the same elements from the one recording, colored by a third, and moves time between axes', async () => {
  const { simulation, rows } = await setup(ieee39), run = simulation.run!, tiles = run.plot!.subplots[0]!.source, voltage = run.trace.axes.y!;
  const angle = run.quantities.find(quantity => quantity.output === 'Va')!;
  run.trace.selectAxes({ y: null });
  await vi.waitFor(() => expect(run.plot).toMatchObject({ x: voltage, y: null, camera: { x: null, y: [0, 20] }, subplots: [{ source: tiles }] }));
  expect(run.trace.canMap({ x: null, y: null })).toBe(false);
  run.trace.selectAxes({ x: null });
  expect(run.trace.axes).toEqual({ x: null, y: voltage });
  run.trace.selectAxes({ x: angle });
  await vi.waitFor(() => expect(run.plot).toMatchObject({ x: angle, y: voltage, subplots: [{ source: tiles, tables: ['Bus'] }] }));
  // A plot of `[x, y]` frames the values it draws, and follows no time.
  expect(run.plot!.camera).toEqual({ x: null, y: null });
  expect(recordings('Bus:Va')).toBe(1);
  // A viewport left by a gesture stays with the quantity across.
  run.viewport({ x: [-1, 1], y: null });
  run.trace.selectAxes({ y: angle });
  await vi.waitFor(() => expect(run.plot!.y).toBe(angle));
  expect(run.plot!.camera).toEqual({ x: [-1, 1], y: null });
  expect(run.trace.canColor(voltage)).toBe(true);
  run.trace.selectColor(voltage);
  await vi.waitFor(() => expect(run.plot!.color).toBe(voltage));
  // A hover reads the color of the frame it lies nearest: the run's row of its place.
  const read = rows.mock.calls.length;
  expect(await run.plot!.subplots[0]!.valueAt(voltage, voltage.channels[0]!.element, 1, new AbortController().signal)).toBe(1);
  expect(rows.mock.calls.slice(read).map(([query]) => query)).toEqual([expect.objectContaining({ from: 1, count: 1 })]);
  // Back across time, the quantity across goes, and its color stays.
  run.trace.selectAxes({ x: null });
  await vi.waitFor(() => expect(run.plot).toMatchObject({ x: null, color: voltage, camera: { x: [0, 20], y: null } }));
  expect(memory.directories).toHaveLength(1);
});

it('records a run in an environment without a GPU', async () => {
  const { simulation } = await setup(ieee39), run = simulation.run!;
  await vi.waitFor(() => expect(referenceOf(run).get('Bus', simulationRow(run), referenceField('Vm'))).toBe(1));
  expect(run.error).toBe('');
  expect(run.failed).toBe(false);
});

it('reads what the State table shows at the time shown, in full precision, only while it shows a class', async () => {
  const { simulation, advance, rows } = await setup(ieee39);
  const run = simulation.run!, bus = run.opened.document.rows('buses')[0]!;
  const reads = () => rows.mock.calls.filter(([query]) => query.at !== undefined).length;
  advance(100, 2, 0.987654321, 'completed');
  await vi.waitFor(() => expect(run.range[1]).toBe(2));
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    run.showValues({ collection: 'buses', class: String(bus.value.class) });
    await vi.waitFor(() => expect(run.values?.at).toBe(2));
    const vm = run.values!.outputs.indexOf('Vm');
    expect(recordedValue(run.values!, bus.ref.id, vm)).toBe(0.987654321);
    run.seek(0);
    await vi.waitFor(() => expect(run.values?.at).toBe(0));
    expect(recordedValue(run.values!, bus.ref.id, vm)).toBe(1);
    run.showValues(null);
    expect(run.values).toBeNull();
    const asked = reads();
    run.seek(1);
    await vi.runOnlyPendingTimersAsync();
    expect(reads()).toBe(asked);
  } finally { vi.useRealTimers(); }
});

it('reopens a completed run after storage fails while replacing the displayed results', async () => {
  const { simulation, advance, start } = await setup(ieee39);
  const previous = simulation.run!;
  advance(200, 2, 1, 'completed');
  await vi.waitFor(() => expect(previous.busy).toBe(false));
  vi.mocked(openTileFolder).mockRejectedValueOnce(new DOMException('Storage temporarily unavailable', 'UnknownError'));
  const next = start([0, 1], 'completed');
  await vi.waitFor(() => expect(next.openingError).toBe('Storage temporarily unavailable'));
  expect(simulation.run).toBe(next);
  simulation.handOver();
  expect(previous.closed).toBe(true);
  next.retryOpening();
  next.retryOpening();
  await vi.waitFor(() => expect(next.plot).toBeDefined());
  expect(next.openingError).toBe('');
  expect(next.plot).toBeDefined();
});

it('keeps solver progress, terminal status and its results when the renderer cannot initialize', async () => {
  vi.mocked(load).mockRejectedValueOnce(new Error('Renderer unavailable'));
  const cancel = vi.fn(async () => {}), results = vi.fn(async () => new MessageChannel().port1);
  const artifacts = [{ name: 'log', file: 'run.log', href: '/runs/test/run.log' }] as const;
  const client: Solver = { ...testSolver, close() {}, start: () => ({ results, cancel, release: async () => {}, accepted: Promise.resolve(), artifacts: Promise.resolve(artifacts),
    async *updates() { yield { state: 'completed', progress: { rows: 2, range: [0, 1] } }; } }) };
  const run = new RunSession([target(client)], await ieee39Run(), carried, defaultResultPolicy, resultsWorker);
  try {
    await vi.waitFor(() => expect(run.error).toBe('Renderer unavailable'));
    expect(run.range).toEqual([0, 1]);
    expect(run.busy).toBe(false);
    expect(run.failed).toBe(false);
    expect(run.reference.artifacts).toEqual([{ ...artifacts[0], file: 'IEEE39.run.log' }]);
    // The State table reads a run's results without the views.
    expect(results).toHaveBeenCalledOnce();
    expect(cancel).not.toHaveBeenCalled();
  } finally { run.close(); }
});

it('switches a branch at its event time, for whatever time each view shows, while a live run continues', async () => {
  const line = testDocument(caseReader.network, parseCase(JSON.stringify(ieee39)), testModels).rows('devices').find(branch.matches)!;
  const { simulation, advance } = await setup(ieee39, { ...studyFormat.create(),
    events: [{ type: 'out_of_service', time: 0.75, device: String(line.value.id) }] });
  const run = simulation.run!;
  const id = run.opened.document.rows('devices').find(row => row.value.id === line.value.id && branch.matches(row))!.ref.id;
  await vi.waitFor(() => expect(run.sources.some(source => source.name === 'switching')).toBe(true));
  const switching = run.sources.find(source => source.name === 'switching') as Data;
  const inService = (at: number) => switching.get('BranchState', id, 'inService', { at });
  run.seek(0.25);
  advance(100, 2, 3);
  expect([0.25, 0.75, 2].map(inService)).toEqual([1, 0, 0]);
  expect(run.playhead.time).toBe(.25);
});

it('changes baseline styling without requesting series or replacing the plot or camera', async () => {
  const { simulation } = await setup(ieee39), run = simulation.run!;
  const plot = run.plot!, requests = follows.mock.calls.length;
  const choice = vi.spyOn(run.trace, 'choice');
  expect(plot.canFillToZero).toBe(true);
  for (const fillToZero of [true, false]) {
    run.configureMonitor({ ...defaultMonitorOptions, fillToZero });
    expect(run.plot).toBe(plot);
    expect(run.plot!.camera).toBe(plot.camera);
    expect(run.plotPending).toBe(false);
    expect(follows.mock.calls).toHaveLength(requests);
  }
  expect(choice).not.toHaveBeenCalled();
});

it('shares a grouped overview and applies native follow only on a camera change', async () => {
  const { simulation } = await setup(ieee39), run = simulation.run!;
  const monitor: MonitorOptions = { ...defaultMonitorOptions, display: 'range', groupBy: 'class', follow: 'trail',
    windowSeconds: 5, yRange: { ['value:' + run.trace.axes.y!.key]: [0, 2] } };
  run.configureMonitor(monitor);
  // The lines on screen keep their own baseline eligibility until the grouped data arrives.
  expect(run.plotPending).toBe(true);
  expect(run.plot!.canFillToZero).toBe(true);
  expect(run.trace.resolveDisplay(monitor.display).canFillToZero).toBe(false);
  await vi.waitFor(() => expect(run.plot!.subplots[0]!.groups).toEqual([{ id: JSON.stringify(['class', 'Bus']), label: 'Bus', columns: run.trace.axes.y!.channels.map(c => c.column) }]));
  const overview = run.plot!, [from, to] = overview.camera.x!;
  expect(overview.camera).toMatchObject({ follow: 'trail', y: [0, 2] });
  expect(to - from).toBe(5);
  run.configureMonitor({ ...monitor, width: 4 });
  expect(run.plot).toBe(overview);
  // Mappings come first: a color quantity draws each element as its own line, and the bands return once it goes.
  const angle = run.quantities.find(quantity => quantity.output === 'Va')!;
  expect(run.trace.canColor(angle)).toBe(true);
  run.trace.selectColor(angle);
  await vi.waitFor(() => expect(run.plot).toMatchObject({ color: angle, subplots: [{ tables: ['Bus'] }] }));
  expect(run.trace.resolveDisplay('range')).toEqual({ mode: 'lines', canGroup: false, canFillToZero: true });
  expect(run.plot!.subplots[0]!.groups).toBeUndefined();
  expect(run.plot!.canFillToZero).toBe(true);
  run.trace.selectColor(null);
  await vi.waitFor(() => expect(run.plot!.subplots[0]!.groups).toHaveLength(1));
  expect(run.plot!.canFillToZero).toBe(false);
  run.configureMonitor({ ...defaultMonitorOptions, xRange: { time: [1, 4] } });
  await vi.waitFor(() => expect(run.plot!.subplots[0]!.groups).toBeUndefined());
  // The groups and the series are two tables of the one recording.
  expect([overview.subplots[0]!.tables, run.plot!.subplots[0]!.tables]).toEqual([[groupTable(overview.subplots[0]!.groups!.map(group => group.id))], ['Bus']]);
  expect(run.plot!.subplots[0]!.source).toBe(overview.subplots[0]!.source);
  run.viewport({ x: [2, 3], y: null });
  expect(run.plotOpening.x).toEqual([2, 3]);
  run.fit();
  expect(run.plot!.camera.x).toEqual([1, 4]);
});

it('records the series shown anew when asked for again after their recording failed', async () => {
  const { simulation } = await setup(ieee39), run = simulation.run!, voltage = run.trace.axes.y!;
  const angle = run.quantities.find(quantity => quantity.output === 'Va')!;
  await vi.waitFor(() => expect(run.outputs).toEqual([{ table: 'Bus', output: 'Vm', name: 'Vm', data: runDataset }]));
  follows.mockRejectedValueOnce(new Error('Disk full.'));
  run.trace.selectAxes({ y: angle });
  await vi.waitFor(() => expect(run.error).toBe('Disk full.'));
  expect(run.plot!.y).toBe(voltage);
  // Asked for again, it records.
  run.trace.selectAxes({ y: voltage });
  run.trace.selectAxes({ y: angle });
  await vi.waitFor(() => expect(run.plot!.y).toBe(angle));
});

it('plots every series of a large quantity and keeps network playback independent', async () => {
  const value = { ...ieee39, buses: [...ieee39.buses, ...Array.from({ length: 513 - ieee39.buses.length }, (_, i) => ({ ...ieee39.buses[0]!, number: 10_000 + i }))] };
  const { simulation } = await setup(value), run = simulation.run!;
  const first = run.trace.axes.y!.channels[0]!;
  expect(run.plot!.y!.channels).toHaveLength(513);
  const base = await (await memory.named(runDataset)).base();
  try { expect([...base.query({ of: 'Bus', select: { series: '$series' } }).fields.series as Float64Array]).toEqual(Array.from({ length: 513 }, (_, index) => index)); }
  finally { base.destroy(); }
  await vi.waitFor(() => expect(referenceOf(run).get('Bus', first.element.id, referenceField('Vm'))).toBe(1));
  run.seek(0.5);
  expect(run.playhead.time).toBe(0.5);
});

it('draws individual lines from the first batch when switching from a completed overview', async () => {
  const { simulation, advance, rows } = await setup(ieee39), run = simulation.run!;
  const y = run.quantities.find(q => q.output === 'Va')!;
  run.configureMonitor({ ...defaultMonitorOptions, display: 'range' });
  run.trace.selectAxes({ y });
  advance(200, 2, 1, 'completed');
  await vi.waitFor(() => {
    expect(run.playhead.time).toBe(2);
    expect(run.plot?.subplots[0]?.groups).toBeDefined();
    expect(run.plot?.y).toBe(y);
  });
  const read = rows.getMockImplementation()!;
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  rows.mockImplementation(async (query, signal) => {
    if (query.from === 2) await blocked;
    return read({ ...query, count: Math.min(2, query.count ?? 2) }, signal);
  });
  run.configureMonitor({ ...defaultMonitorOptions, display: 'lines' });
  try {
    await vi.waitFor(() => {
      expect(run.plot!.subplots[0]!.groups).toBeUndefined();
      expect(run.reference.plot?.through).toBe(1);
    });
    expect(run.playhead.time).toBe(2);
  } finally { release(); }
  await vi.waitFor(() => expect(run.reference.plot?.through).toBe(2));
});

it('shows a dense range by default, shares frequency bands and keeps all individual lines available', async () => {
  const value = { ...ieee39, buses: [...ieee39.buses, ...Array.from({ length: 1025 - ieee39.buses.length }, (_, i) => ({ ...ieee39.buses[0]!, number: 10_000 + i }))] };
  const { simulation, advance } = await setup(value), run = simulation.run!;
  expect(run.plot!.subplots[0]!.groups?.[0]!.columns).toHaveLength(1025);
  const overview = run.plot!, requests = follows.mock.calls.length;
  run.configureMonitor({ ...defaultMonitorOptions, fillToZero: true });
  expect(run.plot).toBe(overview);
  expect(run.plot!.canFillToZero).toBe(false);
  run.configureMonitor(defaultMonitorOptions);
  expect(run.plot).toBe(overview);
  expect(follows.mock.calls).toHaveLength(requests);
  advance(50, 2, 1.1, 'completed');
  await vi.waitFor(() => expect(run.busy).toBe(false));
  const frequency = run.quantities.find(q => q.output === 'busFrequency')!;
  const deviation = run.quantities.find(q => q.output === 'frequencyDeviation')!;
  run.trace.selectAxes({ y: frequency });
  expect(run.plotPending).toBe(true);
  expect(run.plot!.y!.output).toBe('Vm');
  run.trace.selectAxes({ y: deviation });
  await vi.waitFor(() => expect(run.plot!.y).toBe(deviation));
  const before = follows.mock.calls.length;
  run.trace.selectAxes({ y: frequency });
  expect(run.plotPending).toBe(false);
  expect(run.plot!.y).toBe(frequency);
  expect(follows.mock.calls).toHaveLength(before);
  run.configureMonitor({ ...defaultMonitorOptions, display: 'lines' });
  await vi.waitFor(() => expect(run.plot!.subplots[0]!.groups).toBeUndefined());
  expect(run.plot!.y!.channels).toHaveLength(1025);
  expect(run.plot!.canFillToZero).toBe(true);
  run.trace.selectAxes({ x: deviation });
  run.configureMonitor(defaultMonitorOptions);
  expect(run.plot!.x).toBe(deviation);
  expect(run.plot!.subplots[0]!.groups).toBeUndefined();
  expect(run.plot!.canFillToZero).toBe(false);
});

it('restores a frequency plot on the first live samples and honors a new choice', async () => {
  const { simulation, advance, start } = await setup(ieee39), run = simulation.run!;
  advance(50, 2, 1.1, 'completed');
  await vi.waitFor(() => expect(run.busy).toBe(false));
  run.trace.selectAxes({ y: run.quantities.find(q => q.output === 'busFrequency')! });
  await vi.waitFor(() => expect(run.plot!.y!.output).toBe('busFrequency'));
  const next = start([0, 1], 'completed');
  await vi.waitFor(() => expect(next.plot?.y?.output).toBe('busFrequency'));
  expect(next.plot!.y).toBe(run.plot!.y);
  expect(next.plot!.subplots[0]!.source).not.toBe(run.plot!.subplots[0]!.source);
  const last = start();
  await vi.waitFor(() => expect(last.plot?.y?.output).toBe('busFrequency'));
  expect(last.busy).toBe(true);
  last.trace.selectAxes({ y: last.quantities.find(q => q.output === 'Va')! });
  advance(60, 2, 1, 'completed');
  await vi.waitFor(() => expect(last.busy).toBe(false));
  expect(last.trace.axes.y!.output).toBe('Va');
});

it('refreshes the State table when a switch appends a row without advancing time', async () => {
  const { simulation, advance } = await setup(ieee39), run = simulation.run!;
  const bus = run.trace.axes.y!.channels[0]!;
  run.showValues({ collection: 'buses', class: bus.class! });
  await vi.waitFor(() => expect(run.values?.at).toBe(1));
  expect(recordedValue(run.values!, bus.element.id, 0)).toBe(1);
  advance(50, 1, 1.1, 'completed');
  await vi.waitFor(() => expect(recordedValue(run.values!, bus.element.id, 0)).toBe(1.1));
  expect(run.playhead.time).toBe(1);
});

it('shares live frequency samples between State, the plot and network', async () => {
  const { simulation, advance, rows } = await setup(ieee39), run = simulation.run!;
  const voltage = run.trace.axes.y!, firstBus = voltage.channels[0]!, target = { collection: 'buses', class: firstBus.class! } as const;
  const at = 1.02, expected = ieee39.params.freq_base + 1 - Math.exp(-1);
  run.sample([{ collection: 'buses', field: 'busFrequency' }]);
  run.showValues(target);
  await vi.waitFor(() => expect(run.outputs).toHaveLength(1));
  expect(run.trace.axes.y).toBe(voltage);
  expect(run.plot!.y).toBe(voltage);
  const frequency = run.quantities.find(q => q.output === 'busFrequency')!, first = frequency.channels[0]!;
  run.trace.selectAxes({ y: frequency });
  advance(50, at, 1 + 2 * Math.PI * 0.02);
  await vi.waitFor(() => expect(run.values?.at).toBe(at));
  expect(run.busy).toBe(true);
  expect(run.values?.outputs).toContain(frequency.output);
  expect(recordedValue(run.values!, first.element.id, run.values!.outputs.indexOf(frequency.output))).toBeCloseTo(expected, 10);
  await vi.waitFor(() => {
    expect(run.outputs).toEqual([{ table: 'Bus', output: 'frequencyDeviation', name: 'frequencyDeviation', data: runDataset }]);
    expect(run.plot!.y!.output).toBe(frequency.output);
    expect(run.range[1]).toBe(at);
  });
  // The network and the plot draw the frequency's one field.
  const recorded = await (await memory.named(runDataset)).data();
  try {
    expect(recorded.get('Bus', first.element.id, 'frequencyDeviation', { at })).toBeCloseTo(expected - ieee39.params.freq_base, 6);
    // The filter starts at rest. The scene adds the nominal frequency.
    expect(recorded.get('Bus', first.element.id, 'frequencyDeviation', { at: 0 })).toBe(0);
    expect(rows.mock.calls.every(([query]) => query.columns.every(name => !name.startsWith('@')))).toBe(true);
  } finally { recorded.destroy(); }
});

function simulationRow(run: RunSession) {
  return run.reference.channels.find(channel => channel.output === 'Vm')!.element.id;
}
