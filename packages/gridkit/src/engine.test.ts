// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { EngineEvent } from 'solver';
import { gridkit, type EngineRun, type EngineSaid } from './engine.js';
import { placed } from './placed.js';

const study = { system_model_file: 'a.case.msgpack' }, fields: EngineEvent = { kind: 'fields', fields: [] }, end: EngineEvent = { kind: 'end' };

/** An engine worker as a run sees one: its script loads or does not, then GridKit loads in it or does not. */
class Worked {
  onmessage?: (event: { data: EngineSaid }) => void;
  onerror?: (event: { message: string; preventDefault(): void }) => void;
  given: EngineRun | undefined;
  terminated = false;
  constructor() {
    spawned.push(this);
    if ((this.behaviour = behaviours.shift() ?? 'ready') === 'unloadable') queueMicrotask(() => this.onerror?.({ message: '', preventDefault() {} }));
  }
  behaviour: typeof behaviours[number];
  postMessage(run: EngineRun) {
    if (this.behaviour === 'uncloneable') throw new DOMException('Cannot send module', 'DataCloneError');
    this.given = run;
    const say = (data: EngineSaid) => queueMicrotask(() => this.onmessage?.({ data }));
    if (this.behaviour === 'ready') { say({ kind: 'loaded' }); say(fields); say(end); }
    if (this.behaviour === 'broken') say({ kind: 'end', error: { code: 'simulation', message: 'GridKit could not be instantiated.' } });
    if (this.behaviour === 'crashing') { say({ kind: 'loaded' }); queueMicrotask(() => this.onerror?.({ message: 'Out of memory.', preventDefault() {} })); }
  }
  terminate() { this.terminated = true; }
}
let spawned: Worked[], behaviours: ('ready' | 'unloadable' | 'broken' | 'uncloneable' | 'crashing' | 'silent')[];
beforeEach(() => { spawned = []; behaviours = []; vi.stubGlobal('Worker', Worked); });
afterEach(() => vi.unstubAllGlobals());

function run() {
  const events: EngineEvent[] = [];
  return { events, ...gridkit({ address: 'DynamicSimulation.mjs', wasm: {} as WebAssembly.Module }).run(study, {}, event => events.push(event)) };
}

it('gives each run a worker, its solver file placed, and releases it when the run ends', async () => {
  for (const { events } of [run(), run()]) await vi.waitFor(() => expect(events).toEqual([fields, end]));
  expect(spawned.map(({ given, terminated }) => [given?.solver, terminated])).toEqual([[placed(study), true], [placed(study), true]]);
});

it('replaces a GridKit that could not load once, and fails the run with why when its replacement cannot either', async () => {
  behaviours = ['unloadable'];
  const replaced = run();
  await vi.waitFor(() => expect(replaced.events).toEqual([fields, end]));
  expect(spawned.map(worker => worker.terminated)).toEqual([true, true]);
  for (const [behaviour, why] of [['broken', 'GridKit could not be instantiated.'], ['uncloneable', 'Cannot send module']] as const) {
    behaviours = [behaviour, behaviour];
    const { events } = run();
    await vi.waitFor(() => expect(events).toEqual([{ kind: 'end', error: { code: 'simulation', message: `GridKit could not start: ${why}` } }]));
  }
  expect(spawned).toHaveLength(6);
  expect(spawned.every(worker => worker.terminated)).toBe(true);
});

it('says once why GridKit stopped, and nothing of a run that was stopped', async () => {
  behaviours = ['crashing', 'silent'];
  const crashed = run();
  await vi.waitFor(() => expect(crashed.events).toEqual([{ kind: 'end', error: { code: 'simulation', message: 'Out of memory.' } }]));
  const stopped = run();
  stopped.stop();
  expect(spawned.map(worker => worker.terminated)).toEqual([true, true]);
  expect(stopped.events).toEqual([]);
});

it('points a solver file at where a run keeps its files, and refuses a name that is a path', () => {
  const settings = { tmax: 1, dt_monitor: 0.02, max_steps: 0, future: { flags: [false, null] }, events: [{ type: 'future_event', payload: [1, 2] }] };
  expect(placed({ ...settings, system_model_file: 'a.case.msgpack', state_file: 'b.state.msgpack', partition_file: 'p.partition.msgpack',
    output_file: 'custom.csv', output_format: 'csv', output_layout: 'long', output_delim: ';', reference_file: 'reference.csv' }))
    .toEqual({ ...settings, system_model_file: '/files/a.case.msgpack', state_file: '/files/b.state.msgpack',
      partition_file: '/files/p.partition.msgpack', output_file: '/run/rows', output_format: 'binary' });
  // IDA's diagnostics are written only where they are asked for, and where the run reads them.
  expect(placed({ ...study, timing: true, ida_output_file: '../custom.ida.json' }))
    .toEqual({ system_model_file: '/files/a.case.msgpack', timing: true, output_file: '/run/rows', output_format: 'binary', ida_output_file: '/run/ida' });
  expect(() => placed({})).toThrow('packed GridKit case');
  expect(() => placed({ ...study, future_file: 'a.json' })).toThrow('Unknown input: future_file.');
  expect(() => placed({ system_model_file: 'a.case.json' })).toThrow('packed GridKit case');
  expect(() => placed({ ...study, state_file: 'b.state.json' })).toThrow('packed GridKit state');
  expect(() => placed({ ...study, partition_file: 'p.state.msgpack' })).toThrow('packed GridKit partition');
  for (const name of ['../a.case.msgpack', '/etc/passwd', 'a/b.json', '.hidden', 'foo%2fbar', 'a+b', 'A'.repeat(129), '', 7])
    expect(() => placed({ system_model_file: name }), String(name)).toThrow('names no plain file');
});
