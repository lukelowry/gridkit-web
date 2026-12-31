import { CaseDocument, Models, targetOf } from 'formats';
import { packedFile } from 'formats/test/files.ts';
import { testModels } from 'formats/test/models.ts';
import { expect, it, vi } from 'vitest';
import fixture from 'formats/test/small.case.json';
import { openTestCase, smallCase } from '../test/case.js';
import type { TableRows, TableSort } from 'ui';
import { batchSize } from './columns.js';
import type { RunValues } from './values.js';

const { signal } = new AbortController(), buses = { collection: 'buses', class: 'Bus' } as const, branch = { collection: 'devices', class: 'Branch' } as const;
/** What a table shows: its rows in order, each its label and cells. */
const listed = async (rows: TableRows, keys: readonly string[], sort: TableSort | null = null, query = '') =>
  Array.from((await rows.order(query, sort, signal))!, place => { const { label, cells } = rows.row(place, keys); return [label, ...cells]; });
const stateFile = (values: object) => packedFile('small.state.msgpack', { header: {}, ...values });

it('gives a solver the exact bytes of its case, named by them', async () => {
  const opened = await openTestCase(), same = await openTestCase(), changed = await openTestCase({ ...fixture, header: { case_name: 'changed' } });
  expect(opened.input.name).toMatch(/^[\da-f]{64}\.case\.msgpack$/);
  expect(await new Response(await opened.input.open()).bytes()).toEqual(await new Response(smallCase()).bytes());
  expect(same.input.name).toBe(opened.input.name);
  expect(changed.input.name).not.toBe(opened.input.name);
  expect(changed.name).toBe('changed');
});

it('checks the case when asked, and gives an element only its own issues', async () => {
  const opened = await openTestCase(), [line, device] = opened.document.rows('devices');
  const all = await opened.issues();
  expect(all).toMatchObject([{ field: 'ports.input', ref: device!.ref }]);
  expect(await opened.issues(device!.ref)).toEqual(all);
  expect(await opened.issues(line!.ref)).toEqual([]);
});

it('reads the case and its state again with other models', async () => {
  const opened = await openTestCase(fixture, Models.empty), device = opened.document.rows('devices')[1]!;
  const { value: state } = await opened.openState(stateFile({ devices: { 'line-1': { tap: 1 } } }), signal);
  const phase = () => state.fields(branch).some(field => field.id === 'state.phase');
  expect(phase()).toBe(false);
  expect(device.value.ports.input).toBe(0);
  expect(await opened.issues()).toEqual([]);
  // The last models given win, and nothing shows them half read.
  void opened.setModels(new Models([testModels.get('Branch')!]));
  expect(opened.refreshing).toBe(true);
  await opened.setModels(testModels);
  await vi.waitFor(() => expect(opened.refreshing).toBe(false));
  expect(phase()).toBe(true);
  expect(opened.document.get(device.ref)?.value.ports.input).toEqual(opened.document.find('signals', 0));
  expect(await opened.issues()).toMatchObject([{ field: 'ports.input' }]);
  expect(opened.modelsIssue).toBe('');
});

it('reads each state opened, and sorts by the last', async () => {
  const opened = await openTestCase(), [north] = opened.document.rows('buses');
  const { value: first } = await opened.openState(stateFile({ buses: { 1: { Vr: 1 } } }), signal);
  expect(first.element(north!.ref)).toEqual({ Vr: 1 });
  const { value: second } = await opened.openState(stateFile({ buses: { 1: { Vr: 2 } } }), signal);
  expect([first, second].map(state => state.element(north!.ref))).toEqual([{ Vr: 1 }, { Vr: 2 }]);
  const sort = { key: 'state.Vr', dir: 'asc' } as const;
  await expect(listed(opened.table({ target: buses, state: first }), [], sort)).rejects.toMatchObject({ name: 'AbortError' });
  expect(await listed(opened.table({ target: buses, state: second }), ['state.Vr'], sort)).toEqual([['1', '2'], ['2', '']]);
});

it('lists a state and reads its columns, extents and examples without decoding the case', async () => {
  const opened = await openTestCase(), read = vi.spyOn(CaseDocument.prototype, 'rowAt');
  try {
    const { value: state } = await opened.openState(stateFile({ buses: { 1: { Vr: -1, Vi: 0 } } }), signal);
    expect((await opened.columns('Bus', ['state.Vr', 'state.Vi'], 0, signal, state)).fields)
      .toEqual({ 'state.Vr': new Float64Array([-1, NaN]), 'state.Vi': new Float64Array([0, NaN]) });
    expect(await opened.examples(buses, 'state.Vr', state)).toEqual([-1]);
    expect(await opened.extent(buses, 'state.Vr', { state, magnitude: true })).toEqual([1, 1]);
    const rows = opened.table({ target: buses, state }), keys = ['name', 'state.Vr', 'state.Vi'];
    expect(await listed(rows, keys, { key: 'name', dir: 'desc' })).toEqual([['2', 'South', '', ''], ['1', 'North', '-1', '0']]);
    expect([...rows.texts('name')]).toEqual(['North', 'South']);
    expect(read).not.toHaveBeenCalled();
  } finally { read.mockRestore(); }
});

it('reads mixed columns in file order, and only the rows asked for', async () => {
  const many = Array.from({ length: batchSize + 2 }, (_, i) => ({ ...fixture.buses[0]!, number: i + 1, params: { kv: 230, rating: i } }));
  const opened = await openTestCase({ ...fixture, buses: many }), read = vi.spyOn(CaseDocument.prototype, 'rowAt');
  try {
    expect((await opened.columns('Bus', ['number', 'params.kv'], 0, signal)).ids).toHaveLength(many.length);
    expect(read).not.toHaveBeenCalled();
    const { ids, fields } = await opened.columns('Bus', ['number', 'params.rating'], batchSize, signal);
    expect(ids).toEqual(opened.document.ids('buses').slice(batchSize));
    expect(fields).toEqual({ number: new Float64Array([batchSize + 1, batchSize + 2]), 'params.rating': new Float64Array([batchSize, batchSize + 1]) });
    expect(read).toHaveBeenCalledTimes(2);
    const rows = opened.table({ target: buses });
    expect(rows.order('', null, signal)).toHaveLength(many.length);
    expect(rows.row(0, ['params.rating']).cells).toEqual(['0']);
    expect(read).toHaveBeenCalledTimes(3);
  } finally { read.mockRestore(); }
});

it('lists connections by number, and finds each element where it is listed', async () => {
  const opened = await openTestCase(), { document } = opened, [line, device] = document.rows('devices');
  expect(await listed(opened.table({ target: targetOf(line!) }), ['ports.bus1', 'ports.bus2', 'params.R'])).toEqual([['line-1', '1', '2', '0.01']]);
  const all = opened.table({ target: null }), keys = [...document.ids('buses'), ...document.ids('devices'), ...document.ids('signals')];
  expect(keys.map(key => all.row(all.place(key)!, []).key)).toEqual(keys);
  expect(await listed(all, ['class'], null, 'line')).toEqual([['line-1', 'Branch']]);
  const devices = opened.table({ target: targetOf(device!) });
  expect([devices.place(device!.ref.id), devices.place(line!.ref.id), devices.place('gone')]).toEqual([0, undefined, undefined]);
});

it('shows what a run records at each time, sorted by what it is ranked by', async () => {
  const opened = await openTestCase(), [north, south] = opened.document.ids('buses'), rows = new Map([[north!, 0], [south!, 1]]);
  const at = (outputs: readonly string[], ...values: number[]): RunValues => ({ target: buses, at: 0, whole: true, outputs, rows, values: Float64Array.from(values) });
  let values: RunValues | null = null, ranked: RunValues | null = null;
  const table = opened.table({ target: buses, values: () => values, ranked: () => ranked }), sort = { key: 'mon.Vm', dir: 'asc' } as const, keys = ['mon.Vm', 'mon.Va'];
  expect(table.order('', sort, signal)).toBeNull();
  expect(await listed(table, keys)).toEqual([['1', '', ''], ['2', '', '']]);
  values = ranked = at(['Vm'], 1, 2);
  expect(await listed(table, keys, sort)).toEqual([['1', '1', ''], ['2', '2', '']]);
  // Time moves on, and the rows keep the order they had.
  values = at(['Va', 'Vm'], 9, 4, NaN, 3);
  expect(await listed(table, keys, sort)).toEqual([['1', '4', '9'], ['2', '3', '']]);
  ranked = values;
  expect(await listed(table, keys, sort)).toEqual([['2', '3', ''], ['1', '4', '9']]);
});
