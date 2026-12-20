import { caseReader, studyFormat, unpack } from 'formats';
import { SolverError } from 'solver';
import { expect, it, vi } from 'vitest';
import ieee39 from '../../../../library/cases/IEEE39/IEEE39.case.json';
import { compiledFile } from '../../../formats/test/compile.js';
import { networkPlan } from '../network/plan.js';
import { createPreferences } from '../preferences/state.svelte.js';
import { testHost } from '../../test/host.js';
import { caseSession, opening, smallCase as file, connectedSolver } from '../../test/cases.js';
import { inputDownload } from '../downloads.js';
import type { Command } from '../menu.js';
import { Notices } from '../notices.svelte.js';
import { studyInput, studyInputKinds } from '../study/inputs.js';
import { selectedFiles, type FileSource } from 'library';
import { openSolverFile } from '../study/files.js';
import { caseInputs, runFiles } from '../study/prepare.js';
import fixture from '../../../formats/test/small.case.json';

const { monitors } = caseReader;

it('downloads the compiled case byte for byte', async () => {
  const original = file();
  const session = await caseSession(original);
  const download = session.caseDownload;
  if (!('blob' in download)) throw new Error('Expected a file');
  expect(await download.blob).toBe(original);
});

it('passes all three native payloads from selected files directly to GridKit', async () => {
  const input = (kind: string, data: unknown) =>
    compiledFile(`example.${kind}.msgpack`, data);
  const values = { header: {}, buses: { 1: { Vr: 1, Vi: 0 }, 2: { Vr: 0.98, Vi: 0 } }, devices: {} };
  const membership = { name: 'All', internal: [1, 2] };
  const model = input('case', fixture), initial = input('state', values), cut = input('partition', membership);
  const files = selectedFiles([initial, cut]);
  const state = studyInput('state', files, initial.name), partition = studyInput('partition', files, cut.name);
  const session = await caseSession(model, { files, states: [state], partitions: [partition],
    study: studyFormat.create({ case: model.name, state: initial.name, partition: cut.name }) });
  await session.readState();
  await vi.waitFor(() => expect(session.membership).not.toBeNull());
  expect(session.stem).toBe('example');
  expect(session.stateIssues).toEqual([]);
  const ask = vi.spyOn(session.case, 'ask');
  const read = runFiles(model.name, session.case, state, partition);
  const raw = await (await read('case', model.name)).open();
  expect(unpack(new Uint8Array(await raw.arrayBuffer()))).toEqual(fixture);
  const from = await read('state', initial.name), parts = await read('partition', cut.name);
  expect(from.name).toMatch(/\.state\.msgpack$/);
  expect(parts.name).toMatch(/\.partition\.msgpack$/);
  expect(ask).not.toHaveBeenCalled();
  const [first, second] = await Promise.all([parts.open(), parts.open()]);
  expect(second).toBe(first);
  expect(unpack(new Uint8Array(await first.arrayBuffer()))).toEqual(membership);
  expect(ask).not.toHaveBeenCalled();
  // A queued run still owns the prior state.
  session.importInputs([own()], 'state');
  await session.readState();
  const previous = await from.open();
  expect(unpack(new Uint8Array(await previous.arrayBuffer()))).toEqual(values);
  expect(await (await read('state', initial.name)).open()).toBe(previous);
  expect(await state.open()).toBe(initial);
  expect(await partition.open()).toBe(cut);
});

it('rejects malformed case files and invalid study values before publishing a session', async () => {
  await expect(caseSession(new File(['{'], 'invalid.json'))).rejects.toThrow();
  await expect(caseSession(file(), { study: { tmax: Infinity } })).rejects.toThrow('finite number');
});

it('keeps current solver values separate from the opened case', async () => {
  const session = await caseSession(file());
  session.study.update({ ...session.study.value, tmax: 15 });
  expect(session.document.details.name).toBe(fixture.header.case_name);
  expect(session.study.value.tmax).toBe(15);
});

async function firstBus(session: Awaited<ReturnType<typeof caseSession>>) {
  if (!session.inspected) return;
  return session.case.ask('elementState', { state: session.inspected.id, id: session.document.rows('buses')[0]!.ref.id });
}
const own = () => compiledFile('example.state.msgpack', {"header":{},"buses":{"1":{"Vr":1.02,"Vi":-0.1}}});
const peak = () => compiledFile('example.peak.state.msgpack', {"header":{},"buses":{"1":{"Vr":0.98,"Vi":-0.2}}});

it('replaces a state with matching metadata and gives the solver the bytes the view reads', async () => {
  const opened = (voltage: string) => opening(compiledFile('example.state.msgpack', {header:{},buses:{1:{Vr:Number(voltage),Vi:0}}}));
  const first = await opened('1.00'), second = await opened('0.95');
  const session = await caseSession(first.file, { states: first.states });
  for (const [state, voltage] of [[first.states[0]!, 1], [second.states[0]!, 0.95]] as const) {
    session.selectInputs({ states: [state] });
    expect(session.states).toEqual([state]);
    await vi.waitFor(async () => expect((await firstBus(session))?.Vr).toBe(voltage));
    const given = await (await runFiles(session.file, session.case, session.state, null)('state', session.state!.reference)).open();
    expect((unpack(new Uint8Array(await given.arrayBuffer())) as { buses: Record<string, { Vr: number }> }).buses['1']!.Vr).toBe(voltage);
  }
  expect(first.states[0]!.solverFile().name).not.toBe(second.states[0]!.solverFile().name);
});

it('starts runs from the state it opens with, its own by default, reading its values behind it', async () => {
  const { file: opened, states } = await opening(peak(), own());
  const session = await caseSession(opened, { states });
  expect(session.file).toBe('example.case.msgpack');
  expect(session.stem).toBe('example');
  expect(session.states.map(state => state.stem)).toEqual(['example', 'example.peak']);
  expect(session.state).toBe(states[0]);
  expect(session.inspected).toBeNull();
  await session.readState();
  await vi.waitFor(async () => expect(await firstBus(session)).toEqual({ Vr: 1.02, Vi: -0.1 }));
  // Each state gives only the first of the case's two buses.
  expect(session.stateIssues).toEqual(['1 bus has no state.']);
  session.selectInputs({ states: [states[1]!] });
  expect(session.inspected).toBeNull();
  expect(session.stateIssues).toEqual([]);
  await vi.waitFor(async () => expect(await firstBus(session)).toEqual({ Vr: 0.98, Vi: -0.2 }));
  session.selectInputs({ states: null });
  expect(session.state).toBeNull();
  expect(session.stateIssues).toEqual([]);
  const flat = await caseSession(opened, { states, study: studyFormat.create({ case: opened.name }) });
  expect(flat.state).toBeNull();
});

it('says why a state cannot be read, and offers states given since, starting from the first', async () => {
  const broken = await opening(new File(['[]'], 'example.state.msgpack'));
  const session = await caseSession(broken.file, { states: broken.states });
  await session.readState();
  await vi.waitFor(() => expect(session.stateError).toBe('Choose a compiled .state.msgpack file.'));
  expect(session.stateIssues).toEqual(['Choose a compiled .state.msgpack file.']);
  const given = (await opening(peak())).states;
  session.selectInputs({ states: given });
  expect(session.states.map(state => state.stem)).toEqual(['example', 'example.peak']);
  expect(session.state).toBe(given[0]);
  expect(session.stateError).toBe('');
  // The same file given again is offered once.
  session.selectInputs({ states: given });
  expect(session.states).toHaveLength(2);
  // A file given since that does not read is no choice: only the files beside the case stay offered unread.
  session.importInputs([new File(['[]'], 'other.state.msgpack')], 'state');
  await vi.waitFor(() => expect(session.stateError).toBe('Choose a compiled .state.msgpack file.'));
  expect(session.states.map(state => state.stem)).toEqual(['example', 'example.peak']);
});

it('opens with the study a solver file holds, and isolates its edits', async () => {
  const study = { ...studyFormat.create(), tmax: 3, events: [{ type: 'fault_on' as const, time: 1, bus: 1, R: 0, X: 0.01 }] };
  const session = await caseSession(file(), { study });
  expect(session.study.value).toEqual(study);
  if (!Array.isArray(session.study.value.events)) throw new Error('Missing events');
  session.study.setField('time', 2, 0);
  session.study.reset();
  expect(session.study.value).toEqual(study);
  expect(study.events[0]!.time).toBe(1);
});

it('isolates mappings and State edits across sessions of the same file', async () => {
  const { file, states } = await opening(own(), peak());
  const session = await caseSession(file, { solvers: connectedSolver(), states });
  const { mappings, stateTable } = session;
  mappings.set({ mark: 'buses', path: 'color' }, { kind: 'off' });
  stateTable.set('Bus', { columns: [{ key: 'derived.busFrequency', visible: true }], widths: { name: 220 }, sort: { key: 'name', dir: 'asc' } });
  session.selectInputs({ states: [states[1]!] });
  expect(mappings.options).toEqual({ buses: { color: null } });
  expect(stateTable.get('Bus').columns[0]?.key).toBe('derived.busFrequency');

  const next = await caseSession(file, { states });
  expect(next.mappings.options).toEqual({});
  expect(next.stateTable.classes).toEqual({});
  expect(next.state).toBe(states[0]);
  mappings.set({ mark: 'buses', path: 'radius' }, { kind: 'fixed', value: 8 });
  expect(next.mappings.options).toEqual({});
});

it('records branch power only for the IEEE39 case that requested it', async () => {
  const file = compiledFile('IEEE39.case.msgpack', ieee39);
  const session = await caseSession(file, { solvers: connectedSolver() });
  const preferences = createPreferences(testHost(), '{}');
  const selection = () => monitors(session.document, networkPlan({ document: session.document, layers: { mappings: session.mappings.options },
    summary: session.summary, preferences, simulation: true }).wanted());
  const baseline = selection();
  expect(baseline.channels).toHaveLength(88);
  session.mappings.set({ mark: 'branches', path: 'color' }, { kind: 'colormap', colormap: 'viridis', field: 'mon.p1', magnitude: false, domain: 'shown', center: null });
  const mapped = selection();
  expect(mapped.channels).toHaveLength(134);
  expect(mapped.channels.filter(channel => channel.output === 'p1')).toHaveLength(46);
  expect(mapped.monitored_variables.Branch).toEqual({ '*': ['p1'] });
  const next = await caseSession(file, { solvers: connectedSolver() });
  expect(monitors(next.document, next.runNetwork.wanted()).channels.map(channel => channel.column))
    .toEqual(baseline.channels.map(channel => channel.column));
});

it('follows a state named by the editor and restores the imported references on reset', async () => {
  const model = file(), initial = compiledFile('initial.state.msgpack', { header: {} });
  const library = selectedFiles([model, initial]);
  const session = await caseSession(model, { files: library, path: model.name });
  const study = { state_file: './initial.state.msgpack', future: { mode: 'A' } };
  await session.study.importFile(new File([JSON.stringify(study)], 'example.solver.json'));
  await session.readState();
  expect(session.state?.path).toBe(initial.name);
  expect(inputDownload(session.state!).file).toBe(initial.name);
  expect(session.inspected).not.toBeNull();
  session.selectInputs({ states: null });
  expect(session.study.value).toEqual({ future: { mode: 'A' } });
  session.study.reset();
  expect(session.study.value).toEqual(study);
  expect(session.state?.path).toBe(initial.name);
});

it('selects, runs and downloads a library study using the full paths of its inputs', async () => {
  const model = file(), initial = own();
  const casePath = 'region/' + model.name, statePath = 'region/states/' + initial.name;
  const auxPath = 'region/partitions/one.partition.msgpack';
  const files = new Map([[casePath, model], [statePath, initial], [auxPath, compiledFile('one.partition.msgpack', { name:'All', internal:[1,2] })]]);
  const parts = new Map(await Promise.all([...files].map(async ([path, original]) => {
    const [index, data] = unpack<[Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>]>(new Uint8Array(await original.arrayBuffer()));
    return [path, { name: original.name, index: new Blob([index]), data: new Blob([data]) }] as const;
  })));
  const library = { read: vi.fn(async (path: string) => parts.get(path)!) };
  const state = studyInput('state', library, statePath, casePath);
  const session = await caseSession(parts.get(casePath)!, { files: library, path: casePath, states: [state] });
  const study = { system_model_file: '/' + casePath, state_file: '../' + statePath, partition_file: 'partitions/one.partition.msgpack', future: null };
  session.study.update(study);
  await session.readState();
  expect(session.state).toBe(state);
  await vi.waitFor(() => expect(session.membership?.leaves).toHaveLength(1));
  const input = runFiles(casePath, session.case, session.state, session.partition, caseInputs(library));
  expect(await input('case', study.system_model_file)).toBe(session.case.input);
  expect(unpack(new Uint8Array(await (await (await input('state', study.state_file)).open()).arrayBuffer()))).toHaveProperty('header');
  expect(unpack(new Uint8Array(await (await (await input('partition', '/' + auxPath)).open()).arrayBuffer()))).toHaveProperty('name', 'All');
  await expect(input('partition', 'other.json')).rejects.toThrow('selected partition');
  expect(library.read.mock.calls.filter(([path]) => path === auxPath)).toHaveLength(1);
  await expect(input('case', '../' + model.name)).rejects.toThrow('Open the case');
  await expect(input('state', '/states/' + initial.name)).rejects.toThrow('selected state');

  const download = session.solverDownload;
  if (!('blob' in download)) throw new Error('Expected solver JSON');
  const solver = new File([await download.blob], download.file);
  const items = [solver];
  for (const [path, item, native] of [
    [casePath, session.caseDownload, session.case.input],
    [statePath, inputDownload(state), state.solverFile()],
    [auxPath, inputDownload(session.partition!), session.partition!.solverFile()],
  ] as const) {
    expect(await native.open()).toBe(parts.get(path)!.data);
    if (!('blob' in item)) throw new Error('Expected a compiled file');
    const saved = await item.blob;
    expect(new Uint8Array(await saved.arrayBuffer())).toEqual(new Uint8Array(await files.get(path)!.arrayBuffer()));
    items.push(new File([saved], item.file));
  }
  const reopened = await openSolverFile(solver, items);
  expect(reopened.study).toEqual({ ...study, system_model_file: session.caseDownload.file, state_file: inputDownload(state).file, partition_file: 'one.partition.msgpack' });
  expect(reopened.entry.path).toBe(model.name);
  expect(session.study.value).toEqual(study);
});

it('keeps imported nulls and zeroes until a form control explicitly clears its field', async () => {
  const session = await caseSession(file(), { study: { rel_tol: null, events: [{ time: 1, X: null }], future: null } });
  session.study.setField('rel_tol', 0);
  expect(session.study.value.rel_tol).toBe(0);
  session.study.setField('time', null, 0);
  session.study.setField('rel_tol', undefined);
  expect(session.study.value).toEqual({ events: [{ X: null }], future: null });
  session.study.reset();
  expect(session.study.value).toEqual({ rel_tol: null, events: [{ time: 1, X: null }], future: null });
});

it('rejects references to another case without changing the current study or reset value', async () => {
  const notices = new Notices(), session = await caseSession(file(), { notices });
  const original = session.study.value;
  session.study.setField('tmax', 15);
  const wrong = '{"system_model_file":"different.case.msgpack","tmax":2}';
  await session.study.importFile(new File([wrong], 'different.solver.json'));
  expect(notices.list[0]?.text).toContain('different.case.msgpack');
  expect(session.study.value.tmax).toBe(15);
  session.study.json = wrong;
  expect(session.study.jsonError).toContain('different.case.msgpack');
  expect(session.study.value.tmax).toBe(15);
  session.study.reset();
  expect(session.study.value).toEqual(original);
});

it('accepts only whole batches of state and partition inputs in an open case, and says why it took none', async () => {
  const notices = new Notices(), session = await caseSession(file(), { notices });
  const cut = compiledFile('example.partition.msgpack', {"name":"cut","internal":[1,2]});
  for (const name of ['other.case.msgpack', 'other.solver.json', 'unknown.json', 'data.csv']) {
    session.importInputs([own(), cut, new File(['{}'], name)]);
    expect(session.states).toEqual([]);
    expect(session.partitions).toEqual([]);
    expect(notices.list.map(notice => [notice.key, notice.text])).toEqual([['inputs', 'Choose compiled .state.msgpack or .partition.msgpack files.']]);
  }
  session.importInputs([own(), cut]);
  expect(notices.list).toEqual([]);
  expect(session.state?.path).toBe('example.state.msgpack');
  expect(session.partition?.path).toBe(cut.name);
});

it('reads a solver file into Solver, and keeps JSON that does not read until the study changes', async () => {
  const notices = new Notices(), session = await caseSession(file(), { notices });
  await session.study.importFile(new File(['{'], 'broken.solver.json'));
  expect(notices.list.map(notice => [notice.key, notice.text])).toEqual([['solver-settings', expect.any(String)]]);
  await session.study.importFile(new File([JSON.stringify({ tmax: 4 })], 'example.solver.json'));
  expect(session.study.value).toEqual({ tmax: 4 });
  expect(notices.list).toEqual([]);
  session.study.json = '{"tmax": ';
  expect(session.study.json).toBe('{"tmax": ');
  expect(session.study.jsonError).toBe('Enter valid JSON. Check quotes, commas, and braces.');
  expect(session.canRun).toBe(false);
  session.study.json = '{"tmax": 6}';
  expect(session.study.value).toEqual({ tmax: 6 });
  expect(session.study.json).toBe('{"tmax": 6}');
  expect(session.study.jsonError).toBe('');
  session.study.reset();
  expect(session.study.value).toEqual({ tmax: 4 });
  expect(session.study.json).toBe(JSON.stringify({ tmax: 4 }, null, 2));
});

it.each(studyInputKinds)('offers the first %s file and protects an unfinished solver JSON draft', async kind => {
  const pick = vi.fn();
  const session = await caseSession(file());
  const menu = () => session.inputCommands(kind, pick);
  expect(menu().groups).toMatchObject([
    [{ label: 'None', checked: true, disabled: false }],
    [{ label: `Open ${kind}…`, disabled: false }, { label: `Download ${kind}`, disabled: true }],
  ]);
  session.study.json = '{';
  expect(menu().groups).toMatchObject([[{ disabled: true }], [{ disabled: true }, { disabled: true }]]);
  expect(menu().description).toBe('Finish editing Solver JSON first.');
  expect(session.study.json).toBe('{');
});

it('chooses the state runs start from: the case\'s saved states', async () => {
  const { file, states } = await opening(
    compiledFile('example.state.msgpack', {"header":{},"buses":{"1":{"Vr":1,"Vi":0},"2":{"Vr":1,"Vi":0}}}),
    compiledFile('example.peak.state.msgpack', {"header":{},"buses":{"1":{"Vr":1,"Vi":0}}}));
  const session = await caseSession(file, { states });
  const pick = vi.fn();
  const menu = () => session.inputCommands('state', pick);
  const choices = () => menu().groups as Command[][];
  const checked = () => choices()[0]!.map(item => [item.label, item.checked]);

  expect(menu()).toMatchObject({ label: 'State', icon: 'state', detail: 'Default State' });
  expect(menu().description).toBeUndefined();
  expect(checked()).toEqual([['None', false], ['Default State', true], ['peak', false]]);
  expect(choices()[1]!.map(item => [item.label, !!item.disabled])).toEqual([['Open state…', false], ['Download state', false]]);
  choices()[1]![0]!.run();
  expect(pick).toHaveBeenCalledWith('state');

  // A state that leaves a bus flat warns on its row, and says why in its tooltip.
  choices()[0]![2]!.run();
  expect(menu().detail).toBe('peak');
  await vi.waitFor(() => expect(menu()).toMatchObject({ icon: 'warning', description: '1 bus has no state.' }));
  choices()[0]![0]!.run();
  expect(menu()).toMatchObject({ icon: 'state', detail: 'None' });
  expect(session.study.value).not.toHaveProperty('state_file');
  expect(choices()[1]![1]!.disabled).toBe(true);
});

it('cancels superseded state reads and ignores a late result even after reselecting the same input', async () => {
  let resolve!: (file: File) => void;
  const slow = new Promise<File>(done => { resolve = done; });
  const read = vi.fn<FileSource['read']>().mockReturnValueOnce(slow).mockResolvedValueOnce(own());
  const state = studyInput('state', { read }, 'example.state.msgpack');
  const session = await caseSession(file());
  session.selectInputs({ states: [state] });
  const first = session.readState();
  expect(read).toHaveBeenCalledOnce();
  session.selectInputs({ states: null });
  expect(read.mock.calls[0]![1]?.signal?.aborted).toBe(true);
  session.selectInputs({ states: [state] });
  await session.readState();
  resolve(peak());
  await first;
  expect(read).toHaveBeenCalledTimes(2);
  expect((await firstBus(session))?.Vr).toBe(1.02);
  expect(session.stateError).toBe('');
});

it('retries corrected state and partition files at the same paths', async () => {
  const cut = compiledFile('example.partition.msgpack', {"name":"A","internal":[1,2]});
  let fixed = false;
  const read = vi.fn<FileSource['read']>(async path => {
    if (!fixed) return new File(['[]'], path);
    return path === cut.name ? cut : own();
  });
  const library = { read };
  const states = [studyInput('state', library, own().name)];
  const partitions = [studyInput('partition', library, cut.name)];
  const session = await caseSession(file());
  session.selectInputs({ states, partitions });
  await vi.waitFor(() => {
    expect(session.stateError).toBeTruthy();
    expect(session.partitionError).toBeTruthy();
  });
  fixed = true;
  session.selectInputs({ states, partitions });
  await session.readState();
  await vi.waitFor(() => expect(session.membership?.leaves[0]?.label).toBe('A'));
  expect((await firstBus(session))?.Vr).toBe(1.02);
  expect(session.stateError || session.partitionError).toBe('');
  expect(read).toHaveBeenCalledTimes(4);
});

it('aborts both pending input downloads when the case closes', async () => {
  const read = vi.fn<FileSource['read']>((_, { signal } = {}) => new Promise((_, reject) => {
    signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const library = { read };
  const session = await caseSession(file());
  session.selectInputs({
    states: [studyInput('state', library, 'example.state.msgpack')],
    partitions: [studyInput('partition', library, 'example.partition.msgpack')],
  });
  const pending = session.readState();
  session.destroy();
  await pending;
  expect(read).toHaveBeenCalledTimes(2);
  for (const [, options] of read.mock.calls) expect(options?.signal?.aborted).toBe(true);
  expect(session.stateError || session.partitionError).toBe('');
});

it('changes partition independently of state, ignores a late read, and clears on reset', async () => {
  const { file, states } = await opening(own());
  const bytes = compiledFile('example.partition.msgpack', { name: 'Example', partitions: [
    { name: 'East', internal: [1], external: [2] }, { name: 'West', external: [2] },
  ] });
  let release!: (file: File) => void;
  const slow = new Promise<File>(resolve => { release = resolve; });
  const read = vi.fn<FileSource['read']>(() => slow);
  const first = studyInput('partition', { read }, 'slow.partition.msgpack');
  const good = studyInput('partition', selectedFiles([bytes]), bytes.name);
  const session = await caseSession(file, { states, partitions: [first, good] });
  expect(session.partition).toBeNull();
  session.selectInputs({ partitions: [first] });
  session.selectInputs({ partitions: [good] });
  await vi.waitFor(() => expect(session.membership?.leaves).toHaveLength(2));
  release(new File(['{'], 'slow.partition.msgpack'));
  expect(read.mock.calls[0]![1]?.signal?.aborted).toBe(true);
  await slow;
  expect(session.partitionError).toBe('');
  expect(session.partition).toBe(good);
  expect(session.inspected).toBeNull();
  expect(session.study.value.partition_file).toBe(bytes.name);
  expect(session.state).toBe(states[0]);
  const before = session.study.json;
  expect((session.inputCommands('partition', vi.fn()).groups as Command[][]).map(group => group.map(item => item.label))).toEqual([
    ['None', 'slow', 'Default Partition'], ['Open partition…', 'Download partition'],
  ]);
  session.mappings.set({ mark: 'buses', path: 'visible' }, { kind: 'field', field: 'partition.member.1' });
  session.mappings.set({ mark: 'buses', path: 'color' }, { kind: 'colormap', colormap: { kind: 'categorical', values: ['East'], colors: ['#123456'] }, field: 'partition.name', magnitude: false, domain: 'shown', center: null });
  session.mappings.set({ mark: 'buses', path: 'radius' }, { kind: 'fixed', value: 7 });
  session.selectInputs({ partitions: [good] });
  expect(session.mappings.options.buses!.visible).toBe('$partition.member.1');
  expect(session.partitionOf(session.document.rows('buses')[1]!.ref.id)).toBe('External, East, West');
  expect(session.study.json).toBe(before);
  session.study.reset();
  expect(session.mappings.options).toEqual({ buses: { radius: 7 } });
  expect(session.membership).toBeNull();
  expect(session.study.value).not.toHaveProperty('partition_file');
  session.study.json = before;
  await vi.waitFor(() => expect(session.membership).not.toBeNull());
  session.study.json = '{"tmax":';
  session.selectInputs({ states: null });
  session.selectInputs({ partitions: null });
  expect(session.study.json).toBe('{"tmax":');
});

it('keeps a failed selection visible and blocks runs until repaired or cleared', async () => {
  const name = 'other.partition.msgpack', invalid = new File(['{"name":"cut","internal":[1]}'], name);
  const session = await caseSession(file(), { solvers: connectedSolver() });
  session.selectInputs({ partitions: [studyInput('partition', selectedFiles([invalid]), name)] });
  await vi.waitFor(() => expect(session.partitionError).toContain('compiled'));
  expect(session.canRun).toBe(false);
  expect(session.study.value.partition_file).toBe(name);
  session.selectInputs({ partitions: null });
  expect(session.partitionError).toBe('');
  expect(session.membership).toBeNull();
  expect(session.study.value).not.toHaveProperty('partition_file');
});

it('uses an explicitly requested partition on open and reset, including a relative path', async () => {
  const path = 'example/partitions/a.partition.msgpack';
  const bytes = compiledFile('a.partition.msgpack', {"name":"A","internal":[1,2]});
  const partition = studyInput('partition', { read: async () => bytes }, path, 'example/example.case.msgpack');
  const session = await caseSession(file(), { path: 'example/example.case.msgpack', partitions: [partition],
    study: studyFormat.create({ case: 'example.case.msgpack', partition: partition.reference }) });
  await vi.waitFor(() => expect(session.membership?.leaves[0]?.label).toBe('A'));
  expect(session.study.value.partition_file).toBe('partitions/a.partition.msgpack');
  session.study.setField('partition_file', null);
  expect(session.partition).toBeNull();
  session.study.reset();
  expect(session.partition).toBe(partition);
});

it('uses available states as choices when an explicit study has no state', async () => {
  const { file, states } = await opening(own());
  const session = await caseSession(file, { solvers: connectedSolver(), states, study: { tmax: 2, events: [] } });
  expect(session.state).toBeNull();
  expect(session.states).toEqual(states);
  expect(Reflect.set(session.study.value, 'state_file', states[0]!.reference)).toBe(false);
  expect(session.canRun).toBe(true);
});

it('blocks a study with invalid settings and clears the error when corrected', async () => {
  const session = await caseSession(file(), { solvers: connectedSolver() });
  session.study.setField('tmax', -1);
  expect(session.runBlocker).toContain('Use a positive value.');
  expect(session.runStudy()).toBe(false);
  session.study.setField('tmax', 2);
  expect(session.study.issues).toEqual([]);
  expect(session.canRun).toBe(true);
});

it('requires a duration and an event list before running, as GridKit does, and preserves the supplied solver JSON', async () => {
  const session = await caseSession(file(), { solvers: connectedSolver() });
  for (const text of ['{}', '{"events":null}', '{"events":{}}']) {
    session.study.json = text;
    expect(session.runBlocker).toContain('"events"');
    expect(session.runStudy()).toBe(false);
    expect(session.study.value).toEqual(JSON.parse(text));
  }
  session.study.json = '{"events":[]}';
  expect(session.runBlocker).toBe('Duration: Enter a duration.');
  expect(session.runStudy()).toBe(false);
  session.study.json = '{"tmax":1,"events":[]}';
  expect(session.canRun).toBe(true);
});

it.each(['state_file', 'partition_file'])('distinguishes omitted and broken %s', async key => {
  const session = await caseSession(file(), { solvers: connectedSolver() });
  for (const value of [42, null, '', '   ', 'missing.json']) {
    session.study.json = JSON.stringify({ tmax: 1, events: [], [key]: value });
    expect(session.runBlocker).toBeTruthy();
    expect(session.runStudy()).toBe(false);
  }
  session.study.json = '{"tmax":1,"events":[]}';
  expect(session.canRun).toBe(true);
});

it('preserves an invalid draft across competing edits', async () => {
  const opened = await opening(own());
  const session = await caseSession(opened.file);
  session.study.json = '{"tmax":';
  session.study.setField('tmax', 20);
  session.selectInputs({ states: opened.states });
  session.study.update({ tmax: 5 });
  session.study.formatJson();
  expect(session.study.json).toBe('{"tmax":');
  expect(session.study.value.tmax).toBe(10);
  expect(session.state).toBeNull();
});

it('preserves previously accepted study values', async () => {
  const session = await caseSession(file(), { study: { tmax: 10, events: [{ time: 1 }], future: { mode: 'A' } } });
  const previous = session.study.value;
  session.study.setField('time', 2, 0);
  const edited = session.study.value;
  session.study.setField('tmax', 20);
  expect(session.study.value.events).toBe(edited.events);
  expect(previous).toEqual({ tmax: 10, events: [{ time: 1 }], future: { mode: 'A' } });
  expect(session.study.value).toEqual({ tmax: 20, events: [{ time: 2 }], future: { mode: 'A' } });
});

it('sorts and removes events without changing the opening schedule or an invalid draft', async () => {
  const early = { type: 'fault_on', bus: 1, R: 0, X: 0.01, time: 1, extra: { mode: 'A' } };
  const late = { type: 'fault_off', bus: 1, time: 2 };
  const session = await caseSession(file(), { study: { events: [late, early] } });
  const original = session.study.value;
  session.study.json = '{';
  session.study.sortEvents();
  session.study.removeEvent(0);
  session.study.changeEventType(1, 'fault_on', 'fault_off');
  expect(session.study.json).toBe('{');
  expect(session.study.value).toBe(original);
  session.study.reset();
  session.study.sortEvents();
  expect(session.study.value.events).toEqual([early, late]);
  session.study.removeEvent(1);
  expect(session.study.value.events).toEqual([early]);
  expect(original.events).toEqual([late, early]);
  session.study.reset();
  expect(session.study.value).toEqual(original);
});

it('selects both inputs together and replaces a partition at the same path without rereading the state', async () => {
  const { file, states } = await opening(own());
  const partition = (name: string) => {
    const bytes = compiledFile('example.partition.msgpack', { name, internal: [1, 2] });
    return studyInput('partition', selectedFiles([bytes]), bytes.name);
  };
  const session = await caseSession(file, { solvers: connectedSolver() });
  const first = partition('First'), second = partition('Second');
  session.selectInputs({ states, partitions: [first] });
  await vi.waitFor(() => expect(session.canRun).toBe(true));
  expect(session.study.value).toMatchObject({ state_file: states[0]!.reference, partition_file: first.reference });
  expect(session.membership?.leaves[0]?.label).toBe('First');
  const inspected = session.inspected;
  session.selectInputs({ states: [], partitions: [second] });
  await vi.waitFor(() => expect(session.membership?.leaves[0]?.label).toBe('Second'));
  expect(session.partitions).toEqual([second]);
  expect(session.inspected).toBe(inspected);
  expect(session.canRun).toBe(true);
  session.selectInputs({ states: null, partitions: null });
  expect(session.state).toBeNull();
  expect(session.partition).toBeNull();
  expect(session.study.value).not.toHaveProperty('state_file');
  expect(session.study.value).not.toHaveProperty('partition_file');
});

it('keeps valid typed formatting until blur without changing the accepted study', async () => {
  const session = await caseSession(file());
  const text = '{"tmax":3}';
  session.study.json = text;
  const study = session.study.value;
  session.selectInputs({ states: [] });
  expect(session.study.json).toBe(text);
  session.study.formatJson();
  expect(session.study.json).toBe(JSON.stringify(study, null, 2));
  expect(session.study.value).toBe(study);
});

it('shares property rows and preserves the signal and basis when resetting a scale', async () => {
  const session = await caseSession(compiledFile('IEEE39.case.msgpack', ieee39), { solvers: connectedSolver() });
  const { mappings } = session;
  const buses = () => mappings.groups.find(group => group.mark.id === 'buses')!;
  const color = () => buses().rows.find(row => row.path === 'color')!;
  const scale = () => buses().scales.find(row => row.path === 'color')!;
  const { rows, scales } = buses(), initial = rows.find(row => row.path === 'color')!;
  expect(scales.find(row => row.path === 'color')).toBe(initial);
  mappings.choose(initial, 'params.kv');
  expect(color().encoding).toEqual({ kind: 'off' });
  expect(mappings.options.buses?.color).toBeNull();
  mappings.choose(color(), 'params.kv');
  expect(mappings.customized).toBe(false);

  mappings.choose(color(), 'mon.Vm');
  mappings.measure(scale(), 'change', false);
  const row = scale(), encoding = row.scale.encoding;
  if (encoding.kind !== 'colormap') throw new Error('Expected a color scale');
  mappings.set(row, { ...encoding, domain: [-5, 5] });
  expect(mappings.atDefault(scale())).toBe(false);
  mappings.reset(scale());
  expect(scale().scale.measure).toEqual({ output: 'mon.Vm', basis: 'change' });
  expect(mappings.atDefault(scale())).toBe(true);
  expect(session.runNetwork.wanted()).toContainEqual(expect.objectContaining({ output: 'Vm' }));
});

it('keeps compound expressions intact until the user replaces them', async () => {
  const session = await caseSession(compiledFile('IEEE39.case.msgpack', ieee39), { solvers: connectedSolver() });
  const { mappings } = session;
  const node = { add: ['$mon.Vm', '$mon.Va'] };
  mappings.set({ mark: 'buses', path: 'radius' }, { kind: 'formula', node });
  const row = mappings.groups.find(group => group.mark.id === 'buses')!.rows.find(row => row.path === 'radius')!;
  expect(row.encoding).toEqual({ kind: 'formula', node });
  expect(row.scale).toBeNull();
  expect(session.runNetwork.wanted().map(item => item.output)).toEqual(expect.arrayContaining(['Vm', 'Va']));
  mappings.choose(row, 'mon.Va');
  expect(mappings.options).toEqual({});
});

it('excludes an ended solver session from subsequent runs and keeps the local solver usable', async () => {
  const solvers = connectedSolver('Lab'), local = solvers.all[0]!, lab = solvers.all[1]!;
  solvers.added.push(lab);
  const remote = vi.spyOn(lab.connection.value!, 'start').mockImplementation(() => {
    throw new SolverError('session_ended', 'Start gconnect again.');
  });
  const session = await caseSession(file(), { solvers });
  session.include(lab, true);
  expect(session.runStudy({ solver: lab })).toBe(true);
  await vi.waitFor(() => expect(lab.connection.error).toBe('Start gconnect again.'));
  expect(session.included(lab)).toBe(false);
  expect(session.runStudy({ solver: lab })).toBe(false);
  expect(session.runStudy()).toBe(true);
  expect(session.simulation.run?.executions.map(e => e.solver)).toEqual([local.choice]);
  expect(remote).toHaveBeenCalledOnce();
});

it('keeps added solvers out of group runs until selected for this case', async () => {
  const solvers = connectedSolver('Lab'), local = solvers.all[0]!, lab = solvers.all[1]!;
  solvers.added.push(lab);
  const primary = vi.spyOn(local.connection.value!, 'start'), remote = vi.spyOn(lab.connection.value!, 'start');
  const session = await caseSession(file(), { solvers });
  expect(session.included(lab)).toBe(false);
  expect(session.runStudy()).toBe(true);
  await vi.waitFor(() => expect(primary).toHaveBeenCalledOnce());
  expect(remote).not.toHaveBeenCalled();
  session.include(local, false);
  expect(session.canRun).toBe(false);
  expect(session.runStudy()).toBe(false);
  expect(session.runStudy({ solver: lab })).toBe(true);
  await vi.waitFor(() => expect(remote).toHaveBeenCalledOnce());
  session.include(lab, true);
  expect(session.runStudy()).toBe(true);
  await vi.waitFor(() => expect(remote).toHaveBeenCalledTimes(2));
  expect(primary).toHaveBeenCalledOnce();
  const next = await caseSession(file(), { solvers });
  expect(next.included(local)).toBe(true);
  expect(next.included(lab)).toBe(false);
});

it('runs one solver from its row and all solvers from the header, with the same study checks', async () => {
  const solvers = connectedSolver('Other'), first = solvers.all[0]!, second = solvers.all[1]!;
  const primary = vi.spyOn(first.connection.value!, 'start'), other = vi.spyOn(second.connection.value!, 'start');
  const session = await caseSession(file(), { solvers });
  expect(session.runStudy({ solver: second })).toBe(true);
  expect(session.runStudy()).toBe(false);
  await vi.waitFor(() => expect(other).toHaveBeenCalledOnce());
  expect(primary).not.toHaveBeenCalled();
  expect(session.runStudy()).toBe(true);
  await vi.waitFor(() => expect(primary).toHaveBeenCalledOnce());
  expect(other).toHaveBeenCalledTimes(2);
  session.study.update({ ...session.study.value, tmax: -1 });
  expect(session.runStudy({ solver: second })).toBe(false);
  expect(session.runStudy()).toBe(false);
});

it('allows another solver row to join a pending submission but blocks duplicate and incompatible requests', async () => {
  const solvers = connectedSolver('Second'), first = solvers.all[0]!, second = solvers.all[1]!;
  const session = await caseSession(file(), { solvers });
  expect(session.runStudy({ solver: first })).toBe(true);
  expect(session.canRun).toBe(false);
  expect(session.studyBlocker).toBe('');
  expect(session.runStudy({ solver: first })).toBe(false);
  expect(session.runStudy({ solver: second })).toBe(true);
  expect(session.simulation.run?.executions.map(e => e.solver.name)).toEqual(['Test', 'Second']);
  session.study.update({ ...session.study.value, tmax: 12 });
  expect(session.studyBlocker).toBe('Busy.');
});

it('submits a case without an explicit starting state', async () => {
  const solvers = connectedSolver(), solver = solvers.all[0]!.connection;
  const start = vi.spyOn(solver.value!, 'start');
  const branch = JSON.stringify({ ...fixture, devices: fixture.devices.slice(0, 1) });
  const session = await caseSession(compiledFile('branch.case.msgpack', JSON.parse(branch)), { solvers });
  expect(session.runStudy()).toBe(true);
  await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
});

it('checks a replacement fault against the solver independently of the current events', async () => {
  const session = await caseSession(file(), { solvers: connectedSolver(), study: { tmax: 2, events: [{ type: 'custom', time: 1 }] } });
  expect(session.canRun).toBe(true);
  const bus = session.document.rows('buses')[0]!;
  expect(session.actionCommands(bus, () => {})[0]?.disabled).toBe(false);
  expect(session.study.value.events).toEqual([{ type: 'custom', time: 1 }]);
});
