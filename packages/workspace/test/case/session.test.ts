import { caseReader, Models, SolverError, studyFormat, type Model } from 'solver';
import { expect, it, vi } from 'vitest';
import ieee39 from '../../../../library/cases/IEEE39/IEEE39.case.json';
import { networkPlan } from '../../src/network/plan.js';
import { createPreferences } from '../../src/preferences/state.svelte.js';
import { caseSession, opening, smallCase as file, connectedSolver } from '../cases.js';
import { inputDownload } from '../../src/downloads.js';
import type { Command } from '../../src/menu.js';
import { Notices } from '../../src/notices.svelte.js';
import { studyInput, studyInputKinds } from '../../src/study/inputs.js';
import { pickedFiles } from 'library';
import { openSolverFile } from '../../src/study/files.js';
import { caseInputs, runFiles } from '../../src/study/compile.js';
import fixture from '../../../solver/test/small.case.json';

const { compile } = caseReader;

it('preserves native export formatting after a file opens', async () => {
  const session = caseSession();
  const original = JSON.stringify({ ...fixture, devices: [
    { class: 'LoadZ', id: 'load', ports: { bus: 1 }, params: { R: 1, X: 0 } },
  ] }).replace('"R":1', '"R":-1.0');
  await session.open(new File([original], 'example.case.json'));
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const download = session.caseDownload;
  if (!('write' in download) || typeof download.write === 'string') throw new Error('Expected a stream');
  await download.write(new WritableStream({ write: chunk => { chunks.push(chunk as Uint8Array<ArrayBuffer>); } }));
  expect(await new Blob(chunks).text()).toBe(original);
});

it('keeps the previous case and study when a replacement is invalid', async () => {
  const session = caseSession(), close = vi.spyOn(session.simulation, 'close');
  await session.open(file());
  session.study.update({ ...session.study.value, tmax: 15 });
  const current = session.document, study = session.study.value;
  await expect(session.open(new File(['{'], 'invalid.json'))).rejects.toThrow();
  await expect(session.open(file(), { study: { tmax: Infinity } })).rejects.toThrow('finite number');
  expect(close).not.toHaveBeenCalled();
  expect(session.document).toBe(current);
  expect(session.study.value).toBe(study);
  expect(session.busy).toBe(false);
});

it('keeps current solver values separate from the opened case', async () => {
  const session = caseSession();
  await session.open(file());
  session.study.update({ ...session.study.value, tmax: 15 });
  expect(session.document.details.name).toBe(fixture.header.case_name);
  expect(session.study.value.tmax).toBe(15);
});

it('replaces an edited case and closes its run once', async () => {
  const session = caseSession(), close = vi.spyOn(session.simulation, 'close');
  await session.open(file());
  session.study.update({ ...session.study.value, tmax: 15 });
  const current = session.document;
  expect(await session.open(file())).toBe(true);
  expect(session.document).not.toBe(current);
  expect(close).toHaveBeenCalledOnce();
});

async function firstBus(session: ReturnType<typeof caseSession>) {
  if (!session.inspected) return;
  return session.case!.ask('elementState', { state: session.inspected.id, id: session.document.rows('buses')[0]!.ref.id });
}
const own = () => new File(['{"header":{},"buses":{"1":{"Vr":1.02,"Vi":-0.1}}}'], 'example.state.json');
const peak = () => new File(['{"header":{},"buses":{"1":{"Vr":0.98,"Vi":-0.2}}}'], 'example.peak.state.json');

it('replaces a state with matching metadata and gives the solver the bytes the view reads', async () => {
  const session = caseSession();
  const opened = (voltage: string) => opening(new File([
    `{"header":{},"buses":{"1":{"Vr":${voltage},"Vi":0}}}`,
  ], 'example.state.json', { lastModified: 1000 }));
  const first = await opened('1.00'), second = await opened('0.95');
  await session.open(first.file, { states: first.states });
  for (const [state, voltage] of [[first.states[0]!, 1], [second.states[0]!, 0.95]] as const) {
    session.selectInputs({ states: [state] });
    expect(session.states).toEqual([state]);
    await vi.waitFor(async () => expect((await firstBus(session))?.Vr).toBe(voltage));
    const given = await session.state!.open();
    expect(JSON.parse(await given.text()).buses['1'].Vr).toBe(voltage);
  }
  expect(await first.states[0]!.name()).not.toBe(await second.states[0]!.name());
});

it('starts runs from the state it opens with, its own by default, reading its values behind it', async () => {
  const session = caseSession();
  const { file: opened, states } = await opening(peak(), own());
  await session.open(opened, { states });
  expect(session.file).toBe('example.case.json');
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
  session.selectInputs({ states: [states[0]!] });
  // Opened from no state, it starts flat until one is chosen.
  await session.open(opened, { states, study: studyFormat.create({ case: opened.name }) });
  expect(session.state).toBeNull();
  await session.close();
  expect(session.states).toEqual([]);
  expect(session.state).toBeNull();
});

it('says why a state cannot be read, and offers states given since, starting from the first', async () => {
  const session = caseSession();
  const broken = await opening(new File(['[]'], 'example.state.json'));
  await session.open(broken.file, { states: broken.states });
  await session.readState();
  await vi.waitFor(() => expect(session.stateError).toBe('state: Expected an object.'));
  expect(session.stateIssues).toEqual(['state: Expected an object.']);
  const given = (await opening(peak())).states;
  session.selectInputs({ states: given });
  expect(session.states.map(state => state.stem)).toEqual(['example', 'example.peak']);
  expect(session.state).toBe(given[0]);
  expect(session.stateError).toBe('');
  // The same file given again is offered once.
  session.selectInputs({ states: given });
  expect(session.states).toHaveLength(2);
});

it('opens with the study a solver file holds, and isolates its edits', async () => {
  const session = caseSession();
  const study = { ...studyFormat.create(), tmax: 3, events: [{ type: 'fault_on' as const, time: 1, bus: 1, R: 0, X: 0.01 }] };
  await session.open(file(), { study });
  expect(session.study.value).toEqual(study);
  if (!Array.isArray(session.study.value.events)) throw new Error('Missing events');
  session.study.setField('time', 2, 0);
  session.study.reset();
  expect(session.study.value).toEqual(study);
  expect(study.events[0]!.time).toBe(1);
});

it('closing an edited case closes its run once', async () => {
  const session = caseSession(), close = vi.spyOn(session.simulation, 'close');
  await session.open(file());
  session.study.setField('tmax', 20);
  expect(close).not.toHaveBeenCalled();
  expect(session.study.value.tmax).toBe(20);
  expect(await session.close()).toBe(true);
  expect(close).toHaveBeenCalledOnce();
  expect(session.case).toBeNull();
  expect(session.document.size).toBe(0);
  expect(session.study.value.tmax).toBe(10);
});

it('keeps mapping and State edits until a case change succeeds, even when reopening the same file', async () => {
  const session = caseSession({ solvers: connectedSolver() });
  const { file, states } = await opening(own(), peak());
  await session.open(file, { states });
  const { mappings, stateTable } = session;
  mappings.set({ mark: 'buses', path: 'color' }, { kind: 'off' });
  stateTable.set('Bus', { columns: [{ key: 'derived.busFrequency', visible: true }], widths: { name: 220 }, sort: { key: 'name', dir: 'asc' } });
  session.selectInputs({ states: [states[1]!] });
  await expect(session.open(new File(['{'], 'invalid.case.json'))).rejects.toThrow();
  expect(session.mappings).toBe(mappings);
  expect(session.stateTable).toBe(stateTable);
  expect(mappings.options).toEqual({ buses: { color: null } });
  expect(stateTable.get('Bus').columns[0]?.key).toBe('derived.busFrequency');

  expect(await session.open(file, { states })).toBe(true);
  expect(session.mappings.options).toEqual({});
  expect(session.stateTable.classes).toEqual({});
  // An editor from the previous case can only write into its former owner.
  mappings.set({ mark: 'buses', path: 'radius' }, { kind: 'fixed', value: 8 });
  expect(session.mappings.options).toEqual({});
  session.mappings.set({ mark: 'buses', path: 'elevation' }, { kind: 'fixed', value: 1 });
  session.stateTable.set('Bus', { widths: { id: 140 } });
  await session.close();
  expect(session.mappings.options).toEqual({});
  expect(session.stateTable.classes).toEqual({});
  await session.open(file);
  expect(session.mappings.options).toEqual({});
  expect(session.stateTable.classes).toEqual({});
});

it('records branch power only for the IEEE39 case that requested it', async () => {
  const session = caseSession({ solvers: connectedSolver() });
  const file = new File([JSON.stringify(ieee39)], 'IEEE39.case.json');
  await session.open(file);
  const preferences = createPreferences('{}');
  const compiled = () => compile(session.document, networkPlan({ document: session.document, layers: { mappings: session.mappings.options },
    summary: session.summary, preferences, simulation: true }).wanted());
  const baseline = compiled();
  expect(baseline.channels).toHaveLength(88);
  session.mappings.set({ mark: 'branches', path: 'color' }, { kind: 'colormap', colormap: 'viridis', field: 'mon.p1', magnitude: false, domain: 'shown', center: null });
  const mapped = compiled();
  expect(mapped.channels).toHaveLength(134);
  expect(mapped.channels.filter(channel => channel.output === 'p1')).toHaveLength(46);
  expect(compiled()).toBe(mapped);
  await session.open(file);
  expect(compiled().channels.map(channel => channel.column)).toEqual(baseline.channels.map(channel => channel.column));
});

it('follows a state named by the editor and restores the imported references on reset', async () => {
  const session = caseSession(), model = file(), initial = new File(['{"header":{}}'], 'initial.json');
  const library = pickedFiles([model, initial]);
  await session.open(model, { library, path: model.name });
  const study = { state_file: './initial.json', future: { mode: 'A' } };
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
  session.destroy();
});

it('selects, runs and downloads a library study using the full paths of its inputs', async () => {
  const session = caseSession(), model = file(), initial = own();
  const casePath = 'region/' + model.name, statePath = 'region/states/' + initial.name;
  const auxPath = 'region/partitions/one.json';
  const files = new Map([[casePath, model], [statePath, initial], [auxPath, new File(['{"name":"All","internal":[1,2]}'], 'one.json')]]);
  const library = { inventory: { files: [] }, refresh: async () => ({ files: [] }), read: vi.fn(async (path: string) => {
    const file = files.get(path);
    if (!file) throw new Error(path);
    return file;
  }) };
  const state = studyInput('state', library, statePath, casePath);
  try {
    await session.open(model, { library, path: casePath, states: [state] });
    const study = { system_model_file: '/' + casePath, state_file: '../' + statePath, partition_file: 'partitions/one.json', future: null };
    session.study.update(study);
    await session.readState();
    expect(session.state).toBe(state);
    const compiled = { name: 'compiled.case.json', open: () => model };
    await vi.waitFor(() => expect(session.membership?.leaves).toHaveLength(1));
    const input = runFiles(casePath, compiled, session.state, session.partition, caseInputs(library));
    expect(await input('case', study.system_model_file)).toBe(compiled);
    expect(await (await input('state', study.state_file)).open()).toBe(initial);
    expect(await (await input('partition', '/' + auxPath)).open()).toBe(files.get(auxPath));
    await expect(input('partition', 'other.json')).rejects.toThrow('selected partition');
    expect(library.read.mock.calls.filter(([path]) => path === auxPath)).toHaveLength(1);
    await expect(input('case', '../' + model.name)).rejects.toThrow('Open the case');
    await expect(input('state', '/states/' + initial.name)).rejects.toThrow('selected state');

    const download = session.solverDownload;
    if (!('write' in download) || typeof download.write !== 'string') throw new Error('Expected solver JSON');
    const solver = new File([download.write], download.file);
    const items = pickedFiles([model, initial, solver, files.get(auxPath)!]).inventory.files;
    const reopened = await openSolverFile(solver, items);
    expect(reopened.study).toEqual({ ...study, system_model_file: session.caseDownload.file, state_file: inputDownload(state).file, partition_file: 'one.json' });
    expect(reopened.entry.path).toBe(model.name);
    expect(session.study.value).toEqual(study);
  } finally { session.destroy(); }
});

it('keeps imported nulls and zeroes until a form control explicitly clears its field', async () => {
  const session = caseSession();
  try {
    await session.open(file(), { study: { rel_tol: null, events: [{ time: 1, X: null }], future: null } });
    session.study.setField('rel_tol', 0);
    expect(session.study.value.rel_tol).toBe(0);
    session.study.setField('time', null, 0);
    session.study.setField('rel_tol', undefined);
    expect(session.study.value).toEqual({ events: [{ X: null }], future: null });
    session.study.reset();
    expect(session.study.value).toEqual({ rel_tol: null, events: [{ time: 1, X: null }], future: null });
  } finally { session.destroy(); }
});

it('reads a solver file into Solver, and keeps JSON that does not read until the study changes', async () => {
  const notices = new Notices(), session = caseSession({ notices });
  await session.open(file());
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
  const session = caseSession(), pick = vi.fn();
  try {
    await session.open(file());
    const menu = () => session.inputCommands(kind, pick);
    expect(menu().groups).toMatchObject([
      [{ label: 'None', checked: true, disabled: false }],
      [{ label: `Open ${kind}…`, disabled: false }, { label: `Download ${kind}`, disabled: true }],
    ]);
    session.study.json = '{';
    expect(menu().groups).toMatchObject([[{ disabled: true }], [{ disabled: true }, { disabled: true }]]);
    expect(menu().description).toBe('Finish editing Solver JSON first.');
    expect(session.study.json).toBe('{');
  } finally { session.destroy(); }
});

it('chooses the state runs start from: the case\'s saved states', async () => {
  const session = caseSession();
  const { file, states } = await opening(
    new File(['{"header":{},"buses":{"1":{"Vr":1,"Vi":0},"2":{"Vr":1,"Vi":0}}}'], 'example.state.json'),
    new File(['{"header":{},"buses":{"1":{"Vr":1,"Vi":0}}}'], 'example.peak.state.json'));
  await session.open(file, { states });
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

it('changes partition independently of state, ignores a late read, and clears on reset and close', async () => {
  const session = caseSession(), { file, states } = await opening(own());
  const bytes = new File([JSON.stringify({ name: 'Example', partitions: [
    { name: 'East', internal: [1], external: [2] }, { name: 'West', external: [2] },
  ] })], 'example.partition.json');
  let release!: (file: File) => void;
  const slow = new Promise<File>(resolve => { release = resolve; });
  const first = studyInput('partition', { inventory: { files: [] }, refresh: async () => ({ files: [] }), read: () => slow }, 'slow.partition.json');
  const good = studyInput('partition', pickedFiles([bytes]), bytes.name);
  try {
    await session.open(file, { states, partitions: [first, good] });
    expect(session.partition).toBeNull();
    session.selectInputs({ partitions: [first] });
    session.selectInputs({ partitions: [good] });
    await vi.waitFor(() => expect(session.membership?.leaves).toHaveLength(2));
    release(new File(['{'], 'slow.partition.json'));
    await new Promise(resolve => setTimeout(resolve, 0));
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
    await session.close();
    expect(session.partitions).toEqual([]);
    expect(session.membership).toBeNull();
  } finally { session.destroy(); }
});

it('keeps a failed selection visible and blocks runs until repaired or cleared', async () => {
  const session = caseSession({ solvers: connectedSolver() });
  try {
    const name = 'other.partition.json', invalid = new File(['{"name":"cut","internal":[1]}'], name);
    await session.open(file());
    session.selectInputs({ partitions: [studyInput('partition', pickedFiles([invalid]), name)] });
    await vi.waitFor(() => expect(session.partitionError).toContain('Bus 2'));
    expect(session.canRun).toBe(false);
    expect(session.study.value.partition_file).toBe(name);
    session.selectInputs({ partitions: null });
    expect(session.partitionError).toBe('');
    expect(session.membership).toBeNull();
    expect(session.study.value).not.toHaveProperty('partition_file');
  } finally { session.destroy(); }
});

it('uses an explicitly requested partition on open and reset, including a relative path', async () => {
  const session = caseSession(), path = 'example/partitions/a.partition.json';
  const bytes = new File(['{"name":"A","internal":[1,2]}'], 'a.partition.json');
  const partition = studyInput('partition', { inventory: { files: [] }, refresh: async () => ({ files: [] }), read: async () => bytes }, path, 'example/example.case.json');
  try {
    await session.open(file(), { path: 'example/example.case.json', partitions: [partition],
      study: studyFormat.create({ case: 'example.case.json', partition: partition.reference }) });
    await vi.waitFor(() => expect(session.membership?.leaves[0]?.label).toBe('A'));
    expect(session.study.value.partition_file).toBe('partitions/a.partition.json');
    session.study.setField('partition_file', null);
    expect(session.partition).toBeNull();
    session.study.reset();
    expect(session.partition).toBe(partition);
  } finally { session.destroy(); }
});

it('uses available states as choices when an explicit study has no state', async () => {
  const session = caseSession({ solvers: connectedSolver() });
  const { file, states } = await opening(own());
  try {
    await session.open(file, { states, study: { tmax: 2, events: [] } });
    expect(session.state).toBeNull();
    expect(session.states).toEqual(states);
    expect(Reflect.set(session.study.value, 'state_file', states[0]!.reference)).toBe(false);
    expect(session.canRun).toBe(true);
  } finally { session.destroy(); }
});

it('blocks a study with invalid settings and clears the error when corrected', async () => {
  const session = caseSession({ solvers: connectedSolver() });
  try {
    await session.open(file());
    session.study.setField('tmax', -1);
    expect(session.runBlocker).toContain('Use a positive value.');
    expect(session.runStudy()).toBe(false);
    session.study.setField('tmax', 2);
    expect(session.study.issues).toEqual([]);
    expect(session.canRun).toBe(true);
  } finally { session.destroy(); }
});

it('requires an event list before running and preserves the supplied solver JSON', async () => {
  const session = caseSession({ solvers: connectedSolver() });
  try {
    await session.open(file());
    for (const text of ['{}', '{"events":null}', '{"events":{}}']) {
      session.study.json = text;
      expect(session.runBlocker).toContain('"events"');
      expect(session.runStudy()).toBe(false);
      expect(session.study.value).toEqual(JSON.parse(text));
    }
    session.study.json = '{"events":[]}';
    expect(session.canRun).toBe(true);
  } finally { session.destroy(); }
});

it.each(['state_file', 'partition_file'])('distinguishes omitted and broken %s', async key => {
  const session = caseSession({ solvers: connectedSolver() });
  try {
    await session.open(file());
    for (const value of [42, null, '', '   ', 'missing.json']) {
      session.study.json = JSON.stringify({ events: [], [key]: value });
      expect(session.runBlocker).toBeTruthy();
      expect(session.runStudy()).toBe(false);
    }
    session.study.json = '{"events":[]}';
    expect(session.canRun).toBe(true);
  } finally { session.destroy(); }
});

it('preserves an invalid draft across competing edits', async () => {
  const session = caseSession(), opened = await opening(own());
  try {
    await session.open(opened.file);
    session.study.json = '{"tmax":';
    session.study.setField('tmax', 20);
    session.selectInputs({ states: opened.states });
    session.study.update({ tmax: 5 });
    session.study.formatJson();
    expect(session.study.json).toBe('{"tmax":');
    expect(session.study.value.tmax).toBe(10);
    expect(session.state).toBeNull();
  } finally { session.destroy(); }
});

it('preserves previously accepted study values', async () => {
  const session = caseSession();
  try {
    await session.open(file(), { study: { tmax: 10, events: [{ time: 1 }], future: { mode: 'A' } } });
    const previous = session.study.value;
    session.study.setField('time', 2, 0);
    const edited = session.study.value;
    session.study.setField('tmax', 20);
    expect(session.study.value.events).toBe(edited.events);
    expect(previous).toEqual({ tmax: 10, events: [{ time: 1 }], future: { mode: 'A' } });
    expect(session.study.value).toEqual({ tmax: 20, events: [{ time: 2 }], future: { mode: 'A' } });
  } finally { session.destroy(); }
});

it('sorts and removes events without changing the opening schedule or an invalid draft', async () => {
  const session = caseSession();
  const early = { type: 'fault_on', bus: 1, R: 0, X: 0.01, time: 1, extra: { mode: 'A' } };
  const late = { type: 'fault_off', bus: 1, time: 2 };
  try {
    await session.open(file(), { study: { events: [late, early] } });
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
  } finally { session.destroy(); }
});

it('selects both inputs together and replaces a partition at the same path without rereading the state', async () => {
  const session = caseSession({ solvers: connectedSolver() });
  const { file, states } = await opening(own());
  const partition = (name: string) => {
    const bytes = new File([JSON.stringify({ name, internal: [1, 2] })], 'example.partition.json');
    return studyInput('partition', pickedFiles([bytes]), bytes.name);
  };
  try {
    await session.open(file);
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
  } finally { session.destroy(); }
});

it('keeps valid typed formatting until blur without changing the accepted study', async () => {
  const session = caseSession();
  try {
    await session.open(file());
    const text = '{"tmax":3}';
    session.study.json = text;
    const study = session.study.value;
    session.selectInputs({ states: [] });
    expect(session.study.json).toBe(text);
    session.study.formatJson();
    expect(session.study.json).toBe(JSON.stringify(study, null, 2));
    expect(session.study.value).toBe(study);
  } finally { session.destroy(); }
});

it('shares property rows and preserves the signal and basis when resetting a scale', async () => {
  const session = caseSession({ solvers: connectedSolver() });
  await session.open(new File([JSON.stringify(ieee39)], 'IEEE39.case.json'));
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
  const session = caseSession({ solvers: connectedSolver() });
  await session.open(new File([JSON.stringify(ieee39)], 'IEEE39.case.json'));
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
  const session = caseSession({ solvers });
  try {
    await session.open(file());
    session.include(lab, true);
    expect(session.runStudy({ solver: lab })).toBe(true);
    await vi.waitFor(() => expect(session.unsupported.get(lab)).toBe('Start gconnect again.'));
    expect(session.included(lab)).toBe(false);
    expect(session.runStudy({ solver: lab })).toBe(false);
    expect(session.runStudy()).toBe(true);
    expect(session.simulation.latest?.recordings.attempts.map(e => e.solver)).toEqual([local.choice]);
    expect(remote).toHaveBeenCalledOnce();
  } finally { await session.close(); }
});

it('keeps added solvers out of group runs until selected for this case', async () => {
  const solvers = connectedSolver('Lab'), local = solvers.all[0]!, lab = solvers.all[1]!;
  solvers.added.push(lab);
  const primary = vi.spyOn(local.connection.value!, 'start'), remote = vi.spyOn(lab.connection.value!, 'start');
  const session = caseSession({ solvers });
  try {
    await session.open(file());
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
    await session.open(file());
    expect(session.included(local)).toBe(true);
    expect(session.included(lab)).toBe(false);
  } finally { await session.close(); }
});

it('runs one solver from its row and all solvers from the header, with the same study checks', async () => {
  const solvers = connectedSolver('Other'), first = solvers.all[0]!, second = solvers.all[1]!;
  const primary = vi.spyOn(first.connection.value!, 'start'), other = vi.spyOn(second.connection.value!, 'start');
  const session = caseSession({ solvers });
  try {
    await session.open(file());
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
  } finally { await session.close(); }
});

it('allows another solver row to join a pending submission but blocks duplicate and incompatible requests', async () => {
  const solvers = connectedSolver('Second'), first = solvers.all[0]!, second = solvers.all[1]!;
  const session = caseSession({ solvers });
  try {
    await session.open(file());
    expect(session.runStudy({ solver: first })).toBe(true);
    expect(session.canRun).toBe(false);
    expect(session.studyBlocker).toBe('');
    expect(session.runStudy({ solver: first })).toBe(false);
    expect(session.runStudy({ solver: second })).toBe(true);
    expect(session.simulation.latest?.recordings.attempts.map(e => e.solver.name)).toEqual(['Test', 'Second']);
    session.study.update({ ...session.study.value, tmax: 12 });
    expect(session.studyBlocker).toBe('Busy.');
  } finally { await session.close(); }
});

it('inspects the native model catalog even when a translator connects first', async () => {
  const solvers = connectedSolver('Native'), translator = solvers.all[0]!.connection;
  const client = translator.value!, format = client.formats.get('gridkit')!;
  translator.value = { ...client, formats: new Map([['gridkit', { ...format, native: false, models: Models.empty }]]) };
  const session = caseSession({ solvers });
  try {
    await session.open(file());
    expect(session.document.models.get('FutureDevice')).toBeDefined();
    expect(session.unsupported.has(solvers.all[0]!)).toBe(true);
    expect(session.unsupported.has(solvers.all[1]!)).toBe(false);
  } finally { await session.close(); }
});

it('checks bus and reference requirements before submitting to a solver', async () => {
  const solvers = connectedSolver('Other'), other = solvers.all[1]!, client = other.connection.value!;
  const format = { ...client.formats.get('gridkit')!, positiveBusNumbers: true, synchronousReference: true };
  other.connection.value = { ...client, formats: new Map([['gridkit', format]]) };
  const session = caseSession({ solvers });
  try {
    await session.open(file());
    expect(session.unsupported.get(other)).toContain('reference machine');
    for (const number of [1, 0]) {
      const buses = [{ ...fixture.buses[0], number, class: 'BusInfinite' }, fixture.buses[1]];
      await session.open(new File([JSON.stringify({ ...fixture, buses })], 'test.case.json'));
      expect(session.unsupported.get(other)).toContain(number ? 'infinite bus' : 'positive integers');
      expect(session.unsupported.has(solvers.all[0]!)).toBe(false);
    }
  } finally { await session.close(); }
});

it('leaves out the solvers that cannot simulate the case', async () => {
  const solvers = connectedSolver('Other'), first = solvers.all[0]!, second = solvers.all[1]!.connection;
  const session = caseSession({ solvers });
  const current = second.value!, format = current.formats.get('gridkit')!, models = [...format.models];
  const offer = (models: readonly Model[]) => { second.value = { ...current, formats: new Map([['gridkit', { ...format, models: new Models(models) }]]) }; };
  const limit = (name: string, limits: Partial<Model['parameters'][number]>) => offer(models.map(model =>
    ({ ...model, parameters: model.parameters.map(item => item.name === name ? { ...item, ...limits } : item) })));
  const reason = () => session.unsupported.get(solvers.all[1]!);
  try {
    await session.open(file());
    expect(session.unsupported.size).toBe(0);
    offer(models.filter(model => model.class !== 'FutureDevice'));
    expect(reason()).toBe('Unsupported model: FutureDevice.');
    limit('R', { only: 0.01 });
    expect(reason()).toBeUndefined();
    limit('X', { positive: true });
    expect(reason()).toBeUndefined();
    limit('R', { only: 0 });
    expect(reason()).toBe('Branch needs R = 0.');
    expect(session.runStudy()).toBe(true);
    expect(session.simulation.latest?.recordings.attempts.map(e => e.solver.name)).toEqual(['Test']);
    await session.simulation.cancel();

    const open = (R: number, X: number) => session.open(new File([JSON.stringify({ ...fixture,
      devices: [{ ...fixture.devices[0]!, params: { R, X } }] })], 'branch.case.json'));
    await open(0, 0.1);
    expect(reason()).toBeUndefined();
    limit('X', { positive: true });
    await open(0.01, 0);
    expect(reason()).toBe('Branch needs X > 0.');
    first.connection.value = { ...current, formats: new Map() };
    expect(session.unsupported.get(first)).toBe('This solver cannot read this case format.');
    expect(session.runBlocker).toBe('No solver supports this case.');
    expect(session.runStudy()).toBe(false);
  } finally { await session.close(); }
});

it('lets the solver reject a missing starting state without blocking submission', async () => {
  const solvers = connectedSolver(), solver = solvers.all[0]!.connection;
  const session = caseSession({ solvers });
  const current = solver.value!, format = current.formats.get('gridkit')!;
  const models = new Models([{ ...format.models.get('Branch')!, requiresState: true }]);
  solver.value = { ...current, formats: new Map([['gridkit', { ...format, models }]]) };
  const start = vi.spyOn(solver.value, 'start');
  const branch = JSON.stringify({ ...fixture, devices: fixture.devices.slice(0, 1) });
  await session.open(new File([branch], 'branch.case.json'));
  expect(session.runStudy()).toBe(true);
  await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
  await session.close();
});

it('checks a replacement fault against the solver independently of the current events', async () => {
  const session = caseSession({ solvers: connectedSolver() });
  await session.open(file(), { study: { tmax: 2, events: [{ type: 'custom', time: 1 }] } });
  expect(session.canRun).toBe(true);
  const bus = session.document.rows('buses')[0]!;
  expect(session.actionCommands(bus, () => {})[0]?.disabled).toBe(false);
  expect(session.study.value.events).toEqual([{ type: 'custom', time: 1 }]);
  await session.close();
});
