import { referenceField, referenceName, recordingName, recordedValue, type SampledField } from 'case';
import type { Timing } from 'formats';
import { parseCase } from 'formats/test/files.ts';
import { testDocument } from 'formats/test/inputs.ts';
import { testModels } from 'formats/test/models.ts';
import * as latkit from 'latkit';
import type { Data } from 'latkit';
import type { RecordedFields } from 'solver';
import { loadTestLatkit } from 'solver/test/latkit.ts';
import { rows, testSolver, type TestRun } from 'solver/test/solver.ts';
import { flushSync } from 'svelte';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import ieee39 from '../../../library/cases/IEEE39/IEEE39.case.json';
import type { RunRequest, RunSession } from './run.svelte.js';
import { Simulation } from './simulation.svelte.js';

vi.mock('latkit', async importOriginal => {
  const actual = await importOriginal<typeof latkit>();
  return { ...actual, load: vi.fn(actual.load) };
});
beforeAll(loadTestLatkit);
const document = testDocument(parseCase(JSON.stringify(ieee39)), testModels), [one, two] = document.ids('buses') as [string, string];
const fields: RecordedFields = [{ class: 'Bus', variables: ['Va', 'Vm'], ids: ['1', '2'] }];
/** Bus 1's and 2's angles, then their voltages, each rising with time. */
const level = (column: number, time: number) => column + 1 + time;
const voltage: SampledField = { collection: 'buses', field: 'Vm' }, change: SampledField = { collection: 'buses', field: 'Vm~change' };

const open: Simulation[] = [];
afterEach(() => { for (const simulation of open.splice(0)) simulation.close(); });
function started(request: Partial<RunRequest> = {}) {
  const { solver, run: engine } = testSolver(), simulation = new Simulation(async () => solver, { packetBytes: 1 << 20, pendingBytes: 4 << 20 });
  open.push(simulation);
  const start = () => simulation.start({ document, name: 'IEEE39', events: [], duration: 10, offline: [], prepare: async () => ({ solver: { tmax: 10 }, files: {} }), ...request })!;
  return { simulation, engine, start, run: start() };
}
const say = (engine: TestRun, times: readonly number[]) => { if (times[0] === 0) engine.hear({ kind: 'fields', fields }); rows(engine, fields, times, level); };
const at = (run: RunSession, time: number) => vi.waitFor(() => expect(run.clock.time).toBe(time));
const reference = (run: RunSession) => run.recording.sources.find(source => source.name === referenceName) as Data;

it('records what its readers read, and moves time to what all on screen can draw', async () => {
  const { run, engine, simulation } = started();
  run.network.shown = true;
  run.network.want([voltage]);
  const solver = await engine();
  expect(run.submitted).toEqual({ tmax: 10 });
  say(solver, [0, 1]);
  await at(run, 1);
  expect(run.network.outputs).toEqual([{ table: 'Bus', output: 'Vm' }]);
  expect(run.recording.sources.map(source => source.name)).toEqual([recordingName, referenceName]);
  expect(simulation.drawn).toBe(run);
  // Another view reads more, from the first row, and gives nothing to the first.
  const plot = run.recording.reader(), { outputs } = run.network;
  plot.shown = true;
  plot.want([{ collection: 'buses', field: 'Va' }]);
  say(solver, [2, 3]);
  await at(run, 3);
  expect([plot.ready, plot.outputs]).toEqual([true, [{ table: 'Bus', output: 'Va' }]]);
  expect(run.network.outputs).toBe(outputs);
  plot.want([], { quantity: run.quantities.find(({ output }) => output === 'Vm')!, by: 'all', basis: 'value' });
  expect(plot.band).toBeNull();
  await vi.waitFor(() => expect(plot.band?.groups.map(({ label }) => label)).toEqual(['Bus']));
  plot.close();
  solver.hear({ kind: 'end' });
  await vi.waitFor(() => expect(run.status.state).toBe('completed'));
  expect([run.timeline, run.clock.following, run.downloads.map(({ file }) => file)]).toEqual([[0, 10], false, ['IEEE39.results.csv', 'IEEE39.run.log']]);
});

it('holds what GridKit timed, and offers IDA\'s diagnostics of a run that wrote them, read once', async () => {
  const { run, engine } = started(), solver = await engine(), timing = { completed: true, elapsed_seconds: 0.5 } as Timing;
  const file = { completed: true, segment_count: 1, segments: [{ segment_index: 0, steps: [{ step_end_time: 0.5 }, { step_end_time: 1 }] }] };
  say(solver, [0, 1]);
  await vi.waitFor(() => expect(run.recorded).toBe(true));
  expect([run.status.timing, run.diagnostics()]).toEqual([null, null]);
  solver.hear({ kind: 'timing', timing });
  solver.hear({ kind: 'ida', file: new Blob([JSON.stringify(file)]) });
  solver.hear({ kind: 'end' });
  await vi.waitFor(() => expect(run.status.state).toBe('completed'));
  expect(run.status.timing).toEqual(timing);
  expect(run.downloads.map(({ name, file }) => [name, file])).toEqual([['results', 'IEEE39.results.csv'], ['log', 'IEEE39.run.log'], ['ida', 'IEEE39.ida.json']]);
  expect(JSON.parse(await (await run.downloads[2]!.blob()).text())).toEqual(file);
  const read = run.diagnostics();
  expect(run.diagnostics()).toBe(read);
  expect((await read)!.steps).toEqual({ step_end_time: Float64Array.of(0.5, 1) });
});

it('measures from any recorded time by reading one row, and keeps drawing from the last until it is read', async () => {
  const { run, engine } = started();
  run.network.want([change]);
  say(await engine(), [0, 1, 2]);
  await vi.waitFor(() => expect(run.network.ready).toBe(true));
  const from = (id: string) => reference(run).get('Bus', id, referenceField('Vm'));
  expect([from(one), from(two)]).toEqual([3, 4]);
  run.recording.reference = 2;
  expect([run.network.ready, run.network.outputs.length]).toEqual([false, 1]);
  await vi.waitFor(() => expect(run.network.ready).toBe(true));
  expect([from(one), from(two)]).toEqual([5, 6]);
});

it('leaves the network on the replaced run until the new one has something to draw, and then closes it', async () => {
  const { simulation, start, run, engine } = started(), stop = $effect.root(() => { $effect(() => simulation.handOver()); });
  run.network.want([voltage]);
  const first = await engine();
  say(first, [0, 1]); first.hear({ kind: 'end' });
  await vi.waitFor(() => expect([simulation.drawn, run.busy]).toEqual([run, false]));
  run.clock.speed = 2;
  const next = start(), closed = vi.spyOn(run, 'close');
  next.network.want([voltage]);
  flushSync();
  expect([simulation.run, simulation.drawn, next.clock.speed, closed.mock.calls.length]).toEqual([next, run, 2, 0]);
  say(await engine(1), [0]);
  await vi.waitFor(() => expect(simulation.drawn).toBe(next));
  flushSync();
  expect(closed).toHaveBeenCalledOnce();
  stop();
});

it('keeps what a stopped or failed run recorded, and starts no engine for one stopped before it', async () => {
  const { run, engine } = started();
  const solver = await engine();
  say(solver, [0, 1]);
  await vi.waitFor(() => expect(run.recorded).toBe(true));
  await run.stop();
  await vi.waitFor(() => expect([run.stopped, run.error, run.clock.time]).toEqual([true, '', 1]));
  const failed = started(), other = await failed.engine();
  say(other, [0]);
  other.hear({ kind: 'end', error: { code: 'simulation', message: 'Diverged.' } });
  await vi.waitFor(() => expect([failed.run.failed, failed.run.error, failed.run.recorded]).toEqual([true, 'Diverged.', true]));
  let prepared!: () => void;
  const early = started({ prepare: () => new Promise(resolve => { prepared = () => resolve({ solver: {}, files: {} }); }) });
  await vi.waitFor(() => expect(prepared).toBeDefined());
  await early.run.stop();
  prepared();
  expect(early.run.stopped).toBe(true);
  const refused = started({ prepare: () => Promise.reject(new Error('Expected a state.')) });
  await vi.waitFor(() => expect([refused.run.failed, refused.run.error]).toEqual([true, 'Expected a state.']));
});

it('goes on without a renderer, and records again once asked', async () => {
  vi.mocked(latkit.load).mockRejectedValueOnce(new Error('No WebGL.'));
  const { run, engine } = started();
  run.network.shown = true;
  run.network.want([voltage]);
  const solver = await engine();
  say(solver, [0, 1]);
  await vi.waitFor(() => expect([run.error, run.clock.time, run.network.outputs]).toEqual(['No WebGL.', 1, []]));
  run.recording.retry();
  await vi.waitFor(() => expect([run.error, run.network.ready]).toEqual(['', true]));
});

it('reads a class at the time shown, and again when a second row of that time is recorded', async () => {
  const { run, engine } = started(), solver = await engine(), value = () => run.values && recordedValue(run.values, one, 1);
  run.show({ collection: 'buses', class: 'Bus' }, [one]);
  solver.hear({ kind: 'fields', fields });
  rows(solver, fields, [0], () => 1);
  await vi.waitFor(() => expect(value()).toBe(1));
  rows(solver, fields, [0], () => 2);
  await vi.waitFor(() => expect(value()).toBe(2));
});

it('says a signal’s extent as the run records, over all of it or at the time shown', async () => {
  const { run, engine } = started(), life = new AbortController(), whole = vi.fn(), shown = vi.fn(), failed = vi.fn(), solver = await engine();
  say(solver, [0, 1]);
  await vi.waitFor(() => expect(run.clock.time).toBe(1));
  const stop = $effect.root(() => {
    run.watch({ collection: 'buses' }, { field: 'mon.Vm', magnitude: false, domain: 'all' }, life.signal, whole, failed);
    run.watch({ collection: 'buses' }, { field: 'mon.Vm~change', magnitude: false, domain: 'shown' }, life.signal, shown, failed);
  });
  flushSync();
  await vi.waitFor(() => expect([whole.mock.lastCall, shown.mock.lastCall]).toEqual([[[3, 5]], [[1, 1]]]));
  say(solver, [2]);
  await at(run, 2);
  flushSync();
  await vi.waitFor(() => expect([whole.mock.lastCall, shown.mock.lastCall]).toEqual([[[3, 6]], [[2, 2]]]));
  expect(await run.extent({ collection: 'buses' }, { field: 'mon.p1', magnitude: false, domain: 'all' }, life.signal)).toBeNull();
  stop(); life.abort();
  expect(failed).not.toHaveBeenCalled();
});
