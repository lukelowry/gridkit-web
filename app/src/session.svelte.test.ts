import { smallCase } from 'case/test/case.ts';
import { packedFile } from 'formats/test/files.ts';
import { rows } from 'solver/test/solver.ts';
import { loadTestLatkit } from 'solver/test/latkit.ts';
import { flushSync } from 'svelte';
import type { Command, Submenu } from 'ui';
import { beforeAll, expect, it, vi } from 'vitest';
import { testSession } from '../test/workspace.js';
import { caseMenu, elementMenu, runDownloads } from './menus.js';

beforeAll(loadTestLatkit);

const own = () => packedFile('example.state.msgpack', { header: {}, buses: { 1: { Vr: 1.02, Vi: -0.1 }, 2: { Vr: 1, Vi: 0 } } });
const peak = () => packedFile('example.peak.state.msgpack', { header: {}, buses: { 1: { Vr: 0.98, Vi: -0.2 } } });
const cut = () => packedFile('example.partition.msgpack', { name: 'cut', internal: [1, 2] });
const labels = (commands: readonly Command[]) => commands.map(({ label }) => label);

it('offers the inputs beside its case, and warns of one that would not start it', async () => {
  const { app, session } = await testSession([own(), peak()]), pick = vi.fn();
  const menu = (exportable = true) => caseMenu(app, session, exportable, pick) as readonly (readonly (Submenu & Command)[])[], state = () => menu()[0]![0]!, choices = () => state().groups as Command[][];
  expect(state()).toMatchObject({ label: 'State', icon: 'state', detail: 'Default State', description: undefined });
  expect(choices()[0]!.map(({ label, checked }) => [label, checked])).toEqual([['None', false], ['Default State', true], ['peak', false]]);
  expect(choices()[1]!.map(({ label, disabled }) => [label, !!disabled])).toEqual([['Open state…', false], ['Download state', false]]);
  choices()[1]![0]!.run();
  expect(pick).toHaveBeenCalledWith('state');
  choices()[0]![2]!.run(); flushSync();
  await vi.waitFor(() => expect(state()).toMatchObject({ detail: 'peak', icon: 'warning', description: '1 bus has no state.' }));
  choices()[0]![0]!.run(); flushSync();
  expect(state()).toMatchObject({ icon: 'state', detail: 'None' });
  expect(session.study.value).not.toHaveProperty('state_file');
  expect(choices()[1]![1]!.disabled).toBe(true);
  expect(menu()[0]![1]).toMatchObject({ label: 'Partition', detail: 'None' });
  expect(labels(menu()[1]!)).toEqual(['Case information', 'Download case', 'Close case']);
  expect(labels(menu()[2]!)).toEqual(['Export', 'Tutorials', 'Settings']);
  expect([true, false].map(exportable => menu(exportable)[2]![0]!.disabled)).toEqual([false, true]);
});

it('takes only whole batches of inputs, and says why it took none', async () => {
  const { app, session } = await testSession(), { inputs } = session;
  for (const name of ['other.case.msgpack', 'other.solver.json', 'unknown.json', 'data.csv']) {
    session.offer([own(), cut(), new File(['{}'], name)]);
    expect([inputs.state.file, inputs.partition.file]).toEqual([null, null]);
    expect(app.notices.list).toMatchObject([{ key: 'inputs', text: 'Choose state or partition files.' }]);
  }
  session.offer([own(), cut()]);
  expect(app.notices.list).toEqual([]);
  expect([inputs.state.file?.name, inputs.partition.file?.name]).toEqual([own().name, cut().name]);
});

it('reads a state once a view needs it', async () => {
  const { session } = await testSession([own()]);
  flushSync();
  expect(session.inputs.state.loading).toBe(false);
  expect(session.blocker()).toBe('Reading the starting state…');
  session.tables.shown = true; flushSync();
  await vi.waitFor(() => expect(session.inputs.state.value).not.toBeNull());
  expect(session.blocker()).toBe('');
});

it('runs an element’s own event in place of what was scheduled, or shows it in Config first', async () => {
  const { app, session, host, run } = await testSession(), bus = session.opened.document.rowAt('buses', 0)!.ref;
  await app.solver.connect(); flushSync();
  const menu = () => elementMenu(app, session, bus, null);
  expect(menu().label).toBe('Bus 1');
  expect(menu().groups.map(labels)).toEqual([['Simulate fault', 'More…'], ['Show parameters', 'Show state'], ['Properties']]);
  menu().groups[1]![1]!.run();
  expect(session.views).toMatchObject({ table: 'state', selected: bus });
  expect(host.focus).toHaveBeenLastCalledWith('model');
  menu().groups[0]![1]!.run();
  expect(session.study.events.map(({ type }) => type)).toEqual(['fault_on', 'fault_off']);
  expect(host.focus).toHaveBeenLastCalledWith('config');
  expect(session.simulation.run).toBeNull();
  await vi.waitFor(() => expect(menu().groups[0]![0]!.disabled).toBe(false));
  menu().groups[0]![0]!.run();
  expect((await run()).solver.events).toHaveLength(2);
  expect(session.blocker()).toBe('Busy.');
  expect(menu().groups[0]![0]!.disabled).toBe(true);
});

it('says what a run started from once the next would have it otherwise, and what can be kept of it', async () => {
  const { app, session, host, run } = await testSession([own(), peak()]);
  await app.solver.connect();
  await session.inputs.state.read(); flushSync();
  await vi.waitFor(() => expect(session.blocker()).toBe(''));
  session.run();
  const engine = await run(), fields = [{ class: 'Bus', variables: ['Va', 'Vm'], ids: ['1', '2'] }];
  engine.hear({ kind: 'fields', fields });
  rows(engine, fields, [0, 1], () => 1);
  await vi.waitFor(() => expect(session.simulation.run!.recorded).toBe(true));
  expect(session.origin).toBe('');
  session.inputs.select('state', session.inputs.state.files[1]!);
  expect(session.origin).toBe('Results from Default State.');
  session.study.setField('tmax', 3);
  expect(session.origin).toBe('Results from Default State with earlier solver settings.');
  engine.hear({ kind: 'ida', file: new Blob(['{}']) });
  engine.hear({ kind: 'end' });
  await vi.waitFor(() => expect(session.simulation.busy).toBe(false));
  const downloads = runDownloads(session, app);
  expect(labels(downloads)).toEqual(['Download results', 'Download log', 'Download IDA diagnostics', "Download run's solver file"]);
  downloads[2]!.run();
  await vi.waitFor(() => expect(host.save).toHaveBeenCalledOnce());
  expect(host.save.mock.calls[0]![0]).toBe('example.ida.json');
  await vi.waitFor(() => expect(app.notices.announcement.text).toBe('IDA diagnostics download started.'));
  downloads[3]!.run();
  await vi.waitFor(() => expect(host.save).toHaveBeenCalledTimes(2));
  const [name, file] = host.save.mock.calls[1]!;
  expect(name).toBe('example.solver.json');
  expect(JSON.parse(await file.text())).toMatchObject({ tmax: 10, state_file: own().name });
  session.discard();
  expect([session.simulation.run, session.origin]).toEqual([null, '']);
});

it('saves its case byte for byte', async () => {
  const { session, host } = await testSession();
  await session.download();
  const [name, file] = host.save.mock.calls[0]!;
  expect(name).toBe('example.case.msgpack');
  expect(await file.arrayBuffer()).toEqual(await smallCase().arrayBuffer());
});
