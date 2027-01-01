import { Models, unpack, withEvent, type WantedOutput } from 'formats';
import { smallCase } from 'case/test/case.ts';
import { testModels } from 'formats/test/models.ts';
import { expect, it, vi } from 'vitest';
import { listed, openStudy, partitionFile, stateFile } from '../test/study.js';
import { openSolverFile } from './files.js';
import { prepare, runBlocker } from './prepare.svelte.js';

const contents = async (blob: Blob | undefined) => unpack(new Uint8Array(await blob!.arrayBuffer()));

it('gives a solver the files its solver file names, as they were when the run started', async () => {
  const state = stateFile('example.state.msgpack'), cut = partitionFile('example.partition.msgpack');
  const { study, inputs, plan } = await openStudy({ source: listed(state, cut), models: testModels,
    file: { tmax: 5, events: [{ type: 'fault_off', time: 1, bus: 1 }], system_model_file: './example.case.msgpack', state_file: state.name, partition_file: cut.name, output_file: 'mine.csv', outputs: [{ source: 'solver', output_file: 'mine.steps.csv', monitors: ['step'] }], future: null } });
  await inputs.state.read();
  await vi.waitFor(() => expect(runBlocker(study, inputs, plan)).toBe(''));
  const run = prepare(study, inputs, plan);
  expect(run).toMatchObject({ name: 'example', duration: 5, offline: [], events: [{ time: 1, label: 'Clear fault' }] });
  // What is chosen before its solver answers is of the next run.
  inputs.offer([stateFile('other.state.msgpack', { 1: { Vr: 0.5, Vi: 0 } })]);
  study.setField('tmax', 9);
  const { solver, files } = await run.prepare(testModels);
  expect(solver).toEqual({ tmax: 5, events: [{ type: 'fault_off', time: 1, bus: 1 }], output_file: 'mine.csv', outputs: [{ source: 'solver', output_file: 'mine.steps.csv', monitors: ['step'] }], future: null,
    system_model_file: 'study.case.msgpack', state_file: 'study.state.msgpack', partition_file: 'study.partition.msgpack', monitors: { Bus: { '*': ['Va', 'Vm'] } } });
  expect(Object.keys(files)).toEqual([solver.system_model_file, solver.state_file, solver.partition_file]);
  expect(await contents(files[solver.system_model_file as string])).toEqual(await contents(smallCase()));
  expect(await contents(files[solver.state_file as string])).toEqual(await contents(state));
  expect(await contents(files[solver.partition_file as string])).toEqual(await contents(cut));
});

it('names the open case where the solver file names none, and refuses another', async () => {
  const { study, inputs, plan } = await openStudy({ file: { tmax: 1, events: [] } });
  const { solver, files } = await prepare(study, inputs, plan).prepare(testModels);
  expect(solver).toMatchObject({ tmax: 1, system_model_file: 'study.case.msgpack' });
  expect(Object.keys(files)).toHaveLength(1);
  study.setField('system_model_file', 'other.case.msgpack');
  await expect(prepare(study, inputs, plan).prepare(testModels)).rejects.toThrow('Open the case named in the solver file: other.case.msgpack.');
});

it('says what the next run would have otherwise', async () => {
  let mapped: WantedOutput[] = [];
  const source = listed(stateFile('example.state.msgpack'), stateFile('example.peak.state.msgpack'));
  const { study, inputs, plan, opened } = await openStudy({ source, models: Models.empty, mapped: () => mapped });
  const run = prepare(study, inputs, plan);
  inputs.select('state', inputs.state.files[1]!);
  expect(run.changed).toBe('state');
  inputs.select('state', inputs.state.files[0]!);
  study.setField('tmax', 4);
  expect(run.changed).toBe('settings');
  study.setField('tmax', 10);
  expect(run.changed).toBeNull();
  // Its solver's models say what it records.
  mapped = [{ collection: 'devices', class: 'Branch', output: 'p1' }];
  await inputs.state.read();
  const next = prepare(study, inputs, plan);
  await next.prepare(testModels);
  await opened.setModels(testModels);
  expect(next.changed).toBeNull();
  study.update({ ...study.value, monitors: { Bus: { '*': ['Vm'] } } });
  expect(next.changed).toBe('settings');
});

it('saves the solver file of a run to open again beside the files it names', async () => {
  const [state, cut] = [stateFile('example.state.msgpack'), partitionFile('one.partition.msgpack')], source = listed(state, cut);
  const moved = { ...source.inputs.state[0]!, reference: 'states/example.state.msgpack', is: (name: string) => name === 'states/example.state.msgpack' };
  const file = { system_model_file: './example.case.msgpack', state_file: 'states/example.state.msgpack', partition_file: cut.name, tmax: 1, events: [], future: { options: [null, false] } };
  const { study, inputs, plan } = await openStudy({ source: { ...source, inputs: { ...source.inputs, state: [moved] } }, file });
  await inputs.state.read();
  await vi.waitFor(() => expect(inputs.blocker).toBe(''));
  const run = prepare(study, inputs, plan);
  await run.prepare(testModels);
  study.setField('tmax', 2);
  const saved = run.solverFile();
  expect(saved.file).toBe('example.solver.json');
  const reopened = await openSolverFile(new File([saved.blob], saved.file), [smallCase(), state, cut]);
  expect(reopened.study).toEqual({ ...file, state_file: state.name, monitors: { Bus: { '*': ['Va', 'Vm'] } } });
  expect(study.value.state_file).toBe('states/example.state.msgpack');
});

it('says why nothing can run: the inputs, then the events, the settings, the models and what is recorded', async () => {
  const { study, inputs, plan, opened } = await openStudy({ source: listed(stateFile('example.state.msgpack')) });
  const blocker = () => runBlocker(study, inputs, plan);
  study.update({ state_file: 'example.state.msgpack', monitors: {} });
  expect(blocker()).toBe('Reading the starting state…');
  await inputs.state.read();
  expect(blocker()).toContain('Set "events" to an array');
  study.setField('state_file', null);
  for (const events of [null, {}]) {
    study.update({ events });
    expect(blocker()).toContain('"events"');
  }
  study.update({ events: [], monitors: {} });
  expect(blocker()).toBe('Duration: Enter a duration.');
  study.setField('tmax', 1);
  const refreshed = opened.setModels(new Models([testModels.get('Branch')!]));
  expect(blocker()).toBe('Loading solver models…');
  await refreshed;
  expect(blocker()).toBe('Select at least one signal.');
  study.update({ tmax: 1, events: [] });
  expect(blocker()).toBe('');
});

it('checks a solver file that would replace the one held on its own', async () => {
  const { study, inputs, plan, opened } = await openStudy({ file: { tmax: 2, events: [{ type: 'fault_on', time: 3 }] } });
  const [bus] = opened.document.rows('buses'), next = withEvent(study.value, 'fault_on', bus!, 'replace').file;
  expect(runBlocker(study, inputs, plan)).toContain('Event 1, Time');
  expect(runBlocker(study, inputs, plan, next)).toBe('');
  expect(runBlocker(study, inputs, plan, { ...next, tmax: -1 })).toBe('Duration: Use a positive value.');
});
