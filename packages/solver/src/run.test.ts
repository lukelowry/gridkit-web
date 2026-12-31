import { loadTestLatkit } from '../test/latkit.js';
import { Models, type SolverFile, type Timing } from 'formats';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import type { Engine, EngineEvent } from './engine.js';
import { workerSolver, type RunUpdate } from './run.js';
import { serveRun } from './serve.js';
import { memoryStorage, type Storage } from './storage.js';

beforeAll(loadTestLatkit);
const fields = [{ class: 'Bus', variables: ['Vm'], ids: ['1'] }], voltage = Int32Array.of(0), signal = () => new AbortController().signal;
const ports: MessagePort[] = [];
afterEach(() => { for (const port of ports.splice(0)) port.close(); });

/** A run of an engine the test speaks for, served as a worker serves it. */
function started({ setup = async () => 'GridKit', open = async () => memoryStorage(), engine, solver: file = { tmax: 1 } }: { setup?: () => Promise<string>; open?: () => Promise<Storage>; engine?: Engine; solver?: SolverFile } = {}) {
  const said: RunUpdate[] = [], stop = vi.fn(), given: unknown[] = [];
  let report: ((event: EngineEvent) => void) | undefined;
  const solver = workerSolver({ versions: { GridKit: 'test' }, models: Models.empty, setup, worker() {
    const { port1, port2 } = new MessageChannel();
    ports.push(port1, port2);
    serveRun<string>(port1, setup => engine ?? { run(solver, files, hear) { given.push(setup, solver, Object.keys(files)); report = hear; return { stop }; } }, open);
    return port2;
  } });
  const run = solver.start({ solver: file, files: { 'a.case.msgpack': new Blob(['x']) }, baseHz: 60, events: [] }, update => said.push(update));
  return { run, said, stop, given, last: () => said.at(-1), engine: () => vi.waitFor(() => report ?? Promise.reject(new Error('The engine has not started.'))) };
}
const ended = (run: ReturnType<typeof started>, state: string) => vi.waitFor(() => expect(run.last()).toMatchObject({ state }));

it('runs a study, says how far it is, and reads back what it recorded', async () => {
  const study = started(), report = await study.engine();
  expect(study.given).toEqual(['GridKit', { tmax: 1 }, ['a.case.msgpack']]);
  await expect(study.run.values(voltage, { at: 0 }, signal())).rejects.toMatchObject({ code: 'unavailable' });
  report({ kind: 'fields', fields });
  await ended(study, 'running');
  const second = study.run.values(voltage, { row: 1 }, signal());
  report({ kind: 'rows', rows: Float64Array.of(0, 1.1) });
  report({ kind: 'rows', rows: Float64Array.of(1, 0.7) });
  report({ kind: 'log', text: '[WARNING] Hygov: effective Hdam raised' });
  expect([...await second]).toEqual([0.7]);
  report({ kind: 'end' });
  await ended(study, 'completed');
  expect(study.said.map(({ state, rows, range }) => [state, rows, range])).toEqual([['running', 0, null], ['running', 1, [0, 0]], ['running', 2, [0, 1]], ['completed', 2, [0, 1]]]);
  expect(study.last()!.fields).toEqual(fields);
  expect(await study.run.extent({ columns: voltage, basis: 'value', reference: { row: 0 }, magnitude: false, window: { from: 0, count: 2 } }, signal())).toEqual([0.7, 1.1]);
  expect(await (await study.run.log()).text()).toBe('[WARNING] Hygov: effective Hdam raised\n');
  expect(await (await study.run.csv()).text()).toBe('t,Bus_1_Vm\n0.0000000000000000e+00,1.1000000000000001e+00\n1.0000000000000000e+00,6.9999999999999996e-01\n');
  await expect(study.run.values(Int32Array.of(1), { at: 0 }, signal())).rejects.toMatchObject({ code: 'invalid' });
});

it('fails a run that records nothing, or what cannot be trusted, and says what the engine says', async () => {
  const wide = [{ class: 'Bus', variables: ['Vm'], ids: Array.from({ length: 1 << 21 }, () => '') }], simulation = { code: 'simulation', message: 'Aborted(OOM)' };
  for (const [events, error] of [
    [[{ kind: 'fields', fields: wide }], { code: 'output', message: 'Invalid recording width.' }],
    [[{ kind: 'fields', fields }, { kind: 'end' }], { code: 'output', message: 'The simulation recorded no samples.' }],
    [[{ kind: 'fields', fields }, { kind: 'rows', rows: Float64Array.of(1, 0, 0, 0) }], { code: 'output', message: 'The recording\'s times are not ordered.' }],
    [[{ kind: 'end', error: simulation }], simulation],
  ] as [EngineEvent[], object][]) {
    const study = started(), report = await study.engine();
    for (const event of events) report(event);
    await ended(study, 'failed');
    expect(study.last()!.error).toEqual(error);
    expect(study.stop).toHaveBeenCalled();
  }
});

it('says what GridKit timed, and gives IDA\'s diagnostics as written and as columns once it has written them', async () => {
  const study = started(), report = await study.engine(), timing = { completed: true, elapsed_seconds: 0.5 } as Timing;
  const file = { completed: true, segment_count: 1, segments: [{ segment_index: 0, steps: [{ step_end_time: 0.5 }, { step_end_time: 1 }] }] };
  for (const read of [study.run.ida(), study.run.diagnostics()]) await expect(read).rejects.toMatchObject({ code: 'unavailable', message: 'No IDA diagnostics are written.' });
  report({ kind: 'fields', fields });
  report({ kind: 'rows', rows: Float64Array.of(0, 1) });
  report({ kind: 'timing', timing });
  report({ kind: 'ida', file: new Blob([JSON.stringify(file)]) });
  report({ kind: 'end' });
  await ended(study, 'completed');
  expect(study.said.map(({ state, timing, ida }) => [state, !!timing, ida]))
    .toEqual([['running', false, false], ['running', false, false], ['running', true, false], ['running', true, true], ['completed', true, true]]);
  expect(study.last()!.timing).toEqual(timing);
  expect(JSON.parse(await (await study.run.ida()).text())).toEqual(file);
  // Its steps leave the worker with each answer, so each reads the file anew.
  for (const _ of [0, 1]) expect(await study.run.diagnostics()).toEqual({ completed: true, segments: [{ segment_index: 0 }], steps: { step_end_time: Float64Array.of(0.5, 1) } });
});

it('stops a run that would record more than fits before its first row', async () => {
  const study = started({ solver: { tmax: 10, dt_monitor: 1 }, open: async () => memoryStorage(100) }), report = await study.engine();
  report({ kind: 'fields', fields });
  await ended(study, 'failed');
  expect(study.last()).toMatchObject({ rows: 0, error: { code: 'storage', message: 'Recording exceeds session memory. Record fewer signals or shorten the run.' } });
  expect(study.stop).toHaveBeenCalled();
});

it('stops a run at once and keeps what it recorded, and hears nothing of the engine after', async () => {
  const study = started(), report = await study.engine();
  report({ kind: 'fields', fields });
  report({ kind: 'rows', rows: Float64Array.of(0, 1) });
  await study.run.stop();
  report({ kind: 'rows', rows: Float64Array.of(1, 2) });
  expect(study.stop).toHaveBeenCalledOnce();
  expect(study.last()).toMatchObject({ state: 'cancelled', rows: 1 });
  expect([...await study.run.values(voltage, { at: 5 }, signal()), ...await study.run.values(voltage, { row: 5 }, signal())]).toEqual([1, NaN]);
});

it('starts no engine for a run stopped while it was prepared', async () => {
  let ready!: (setup: string) => void;
  const study = started({ setup: () => new Promise(resolve => { ready = resolve; }) });
  await study.run.stop();
  expect(study.last()).toMatchObject({ state: 'cancelled' });
  ready('GridKit');
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(study.given).toEqual([]);
});

it('says why a run could not start', async () => {
  const refuse = (message: string, code?: string) => () => Promise.reject(Object.assign(new Error(message), code && { code }));
  for (const [options, error] of [
    [{ setup: refuse('Failed to fetch', 'unavailable') }, { code: 'unavailable', message: 'Failed to fetch' }],
    [{ open: refuse('Disk full.') }, { message: 'Disk full.' }],
    [{ engine: { run() { throw Object.assign(new Error('Expected a packed GridKit case.'), { code: 'invalid' }); } } }, { code: 'invalid' }],
  ] as [Parameters<typeof started>[0], object][]) {
    const study = started(options);
    await ended(study, 'failed');
    expect(study.last()!.error).toMatchObject(error);
  }
});

it('removes all a run kept when it closes, and answers no more', async () => {
  const kept = memoryStorage(), remove = vi.spyOn(kept, 'remove'), study = started({ open: async () => kept });
  await study.engine();
  const heard = study.said.length;
  await study.run.close();
  expect(remove).toHaveBeenCalledOnce();
  expect(study.stop).toHaveBeenCalledOnce();
  expect(study.said).toHaveLength(heard);
  await expect(study.run.log()).rejects.toMatchObject({ name: 'AbortError' });
});
