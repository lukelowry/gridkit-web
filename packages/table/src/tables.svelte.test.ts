import { Views, type OpenState, type RunValues } from 'case';
import { openTestCase } from 'case/test/case.ts';
import { targetKey } from 'formats';
import { packedFile } from 'formats/test/files.ts';
import { createPreferences } from 'preferences';
import { expect, it } from 'vitest';
import { tableFields } from './fields.js';
import { Tables } from './tables.svelte.js';

const { signal } = new AbortController();
const bus = { collection: 'buses', class: 'Bus' } as const, branch = { collection: 'devices', class: 'Branch' } as const;

async function shown() {
  const opened = await openTestCase(), views = new Views(opened), kept = new Map<string, string>();
  const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } };
  const preferences = createPreferences(tableFields, storage);
  let state = $state.raw<{ file: object | null; value: OpenState | null; error: string }>({ file: null, value: null, error: '' });
  let run = $state.raw<ReturnType<typeof recorded> | null>(null);
  const [north] = opened.document.ids('buses');
  /** A run that recorded `outputs` of a bus. */
  function recorded(outputs: readonly string[], given: readonly number[], { playing = false, whole = true, busy = false } = {}) {
    const values: RunValues = { target: bus, at: 1, whole, outputs, rows: new Map([[north!, 0]]), values: Float64Array.from(given) };
    return { busy, recorded: outputs.length > 0, outputsByTarget: new Map(outputs.length ? [[targetKey(bus), new Set(outputs)]] : []), values: outputs.length ? values : null, clock: { playing } };
  }
  const tables = new Tables(opened, views, preferences, () => state, () => run);
  tables.shown = true;
  return { opened, views, tables, storage, preferences,
    keys: () => tables.visible.map(({ key }) => key),
    cells: async () => Array.from((await tables.rows.order('', tables.sort, signal))!, place => tables.rows.row(place, tables.visible.map(({ key }) => key)).cells),
    async read(file: object) {
      state = { file, value: (await opened.openState(packedFile('small.state.msgpack', { header: {}, ...file }), signal)).value, error: '' };
    },
    named(file: object | null, error = '') { state = { file, value: null, error }; },
    record(...given: Parameters<typeof recorded>) { run = recorded(...given); } };
}

it('shows what the case gives a class, by name where any has one, and every class by class and name', async () => {
  const { views, tables, keys, cells } = await shown();
  expect([tables.label, keys()]).toEqual(['Bus', ['name', 'params.kv']]);
  expect(await cells()).toEqual([['North', '230'], ['South', '230']]);
  views.tableClass = targetKey(branch);
  expect(tables.visible.map(({ label, group, numeric, precision }) => [label, group, numeric, precision])).toEqual([
    ['bus1', 'Connections', true, undefined], ['bus2', 'Connections', true, undefined], ['R', 'Parameters', true, 6], ['X', 'Parameters', true, 6]]);
  expect(await cells()).toEqual([['1', '2', '0.01', '0.1']]);
  views.tableClass = '';
  expect([tables.label, keys(), tables.columns.map(({ key }) => key)]).toEqual(['All classes', ['class', 'name'], ['name']]);
});

it('offers every output of a class in State, and shows those a run recorded first, in its order', async () => {
  const { views, tables, keys, cells, read, record } = await shown();
  views.table = 'state';
  expect(keys()).toEqual(['name']);
  await read({ buses: { 1: { Vr: 1.02, Vi: -0.01 } } });
  expect(keys()).toEqual(['name', 'state.Vr', 'state.Vi']);
  expect(tables.columns.filter(({ visible }) => !visible).map(({ label, group }) => [label, group]))
    .toEqual(expect.arrayContaining([['Vm', 'Monitor'], ['Bus frequency', 'Derived']]));
  record(['Vm', 'busFrequency', 'Va'], [0.98, 60, -4]);
  expect(keys()).toEqual(['name', 'mon.Vm', 'mon.Va', 'state.Vr', 'state.Vi']);
  tables.toggle('derived.busFrequency');
  expect(tables.visible.map(({ key, menu }) => [key, !!menu]).slice(1, 4)).toEqual([['mon.Vm', false], ['derived.busFrequency', true], ['mon.Va', false]]);
  expect(await cells()).toEqual([['North', '0.98', '60', '-4', '1.02', '-0.01'], ['South', '', '', '', '', '']]);
  // What was recorded is of buses alone.
  views.tableClass = targetKey(branch);
  expect(keys()).toEqual(['state.tap', 'state.phase', 'state.in_service']);
});

it('keeps the choices of each class: of Parameters in the browser, of State with the case', async () => {
  const { views, tables, keys, storage, preferences, read } = await shown();
  views.tableClass = targetKey(branch);
  tables.move('params.X', 'ports.bus1', false);
  tables.toggle('params.R');
  expect(keys()).toEqual(['params.X', 'ports.bus1', 'ports.bus2']);
  tables.sort = { key: 'ports.bus1', dir: 'desc' };
  tables.widths = { 'params.X': 200 };
  tables.move('params.X', 'missing', true);
  const again = createPreferences(tableFields, storage).value.tables;
  expect(again).toEqual(preferences.value.tables);
  expect(again[targetKey(branch)]).toEqual({ order: ['params.X', 'ports.bus1', 'ports.bus2', 'params.R'], visible: { 'params.R': false },
    widths: { 'params.X': 200 }, sort: { key: 'ports.bus1', dir: 'desc' } });
  // A sort by a column that is hidden waits for it.
  tables.toggle('ports.bus1');
  expect(tables.sort).toBeNull();
  tables.reset();
  expect([keys(), tables.widths, tables.sort]).toEqual([['ports.bus1', 'ports.bus2', 'params.R', 'params.X'], {}, { key: 'ports.bus1', dir: 'desc' }]);
  views.tableClass = targetKey(bus);
  expect(tables.sort).toBeNull();
  views.table = 'state';
  await read({ buses: { 1: { Vr: 1.02 } } });
  tables.toggle('state.Vr');
  expect(keys()).toEqual(['name', 'state.Vi']);
  views.table = 'parameters';
  expect(keys()).toEqual(['name', 'params.kv']);
  expect(preferences.value.tables).not.toHaveProperty([targetKey(bus)]);
});

it('keeps its columns while another state is read, and until a new run has recorded something', async () => {
  const { views, keys, read, named, record } = await shown();
  views.table = 'state';
  await read({ buses: { 1: { Vr: 1.02 } } });
  expect(keys()).toEqual(['name', 'state.Vr', 'state.Vi']);
  named({});
  expect(keys()).toEqual(['name', 'state.Vr', 'state.Vi']);
  record(['Vm'], [1]);
  expect(keys()).toEqual(['name', 'mon.Vm', 'state.Vr', 'state.Vi']);
  record([], [], { busy: true });
  expect(keys()).toEqual(['name', 'mon.Vm', 'state.Vr', 'state.Vi']);
  record([], []);
  named({}, 'Not a state.');
  expect(keys()).toEqual(['name']);
});

it('reads the rows drawn of State from a run, and the whole class to sort by what it recorded', async () => {
  const { opened, views, tables, record } = await shown(), ids = opened.document.ids('buses');
  tables.list(ids);
  expect(tables.reads).toBeNull();
  views.table = 'state';
  expect(tables.reads).toEqual({ target: bus, ids });
  const { reads } = tables;
  tables.list([...ids]);
  expect(tables.reads!.ids).toBe(reads!.ids);
  record(['Vm'], [1]);
  tables.sort = { key: 'mon.Vm', dir: 'asc' };
  expect(tables.reads).toEqual({ target: bus, ids: null });
  tables.shown = false;
  expect(tables.reads).toBeNull();
});

it('keeps the order of rows sorted by what a run recorded while time moves', async () => {
  const { views, tables, cells, record } = await shown(), order = () => tables.rows.order('', tables.sort, signal);
  views.table = 'state';
  record(['Vm'], [1], { whole: false });
  tables.sort = { key: 'mon.Vm', dir: 'desc' };
  // The rows drawn do not say how the class is sorted.
  expect(order()).toBeNull();
  record(['Vm'], [2], { playing: true });
  expect(await cells()).toEqual([['North', '2'], ['South', '']]);
  // One whole read is enough to sort by. From there only what is drawn is read.
  expect(tables.reads!.ids).not.toBeNull();
  tables.sort = { key: 'mon.Vm', dir: 'asc' };
  expect(await cells()).toEqual([['North', '2'], ['South', '']]);
  tables.toggle('mon.Vm');
  expect(tables.sort).toBeNull();
});
