import { CaseDocument, Models, targetOf } from 'formats';
import { packedFile } from 'formats/test/files.ts';
import { testModels } from 'formats/test/models.ts';
import { expect, it, vi } from 'vitest';
import fixture from 'formats/test/small.case.json';
import { openTestCase, smallCase } from '../test/case.js';
import { batchSize } from './columns.js';

const { signal } = new AbortController(), buses = { collection: 'buses', class: 'Bus' } as const, branch = { collection: 'devices', class: 'Branch' } as const;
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

it('answers only for the last state opened', async () => {
  const opened = await openTestCase(), [north] = opened.document.rows('buses');
  const { value: first } = await opened.openState(stateFile({ buses: { 1: { Vr: 1 } } }), signal);
  expect(await first.element(north!.ref)).toEqual({ Vr: 1 });
  const { value: second } = await opened.openState(stateFile({ buses: { 1: { Vr: 2 } } }), signal);
  await expect(first.element(north!.ref)).rejects.toMatchObject({ name: 'AbortError' });
  expect(await second.element(north!.ref)).toEqual({ Vr: 2 });
});

it('lists a state and reads its columns, extents and examples without decoding the case', async () => {
  const opened = await openTestCase(), read = vi.spyOn(CaseDocument.prototype, 'rowAt');
  try {
    const { value: state } = await opened.openState(stateFile({ buses: { 1: { Vr: -1, Vi: 0 } } }), signal);
    expect((await opened.columns('Bus', ['state.Vr', 'state.Vi'], 0, signal, state)).fields)
      .toEqual({ 'state.Vr': new Float64Array([-1, NaN]), 'state.Vi': new Float64Array([0, NaN]) });
    expect(await opened.examples(buses, 'state.Vr', state)).toEqual([-1]);
    expect(await opened.extent(buses, 'state.Vr', { state, magnitude: true })).toEqual([1, 1]);
    expect(await opened.table({ target: buses, keys: ['name', 'state.Vr', 'state.Vi'], state }).window('', null, 0, 1))
      .toMatchObject({ total: 2, rows: [{ cells: ['North', '-1', '0'] }] });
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
    expect(await opened.table({ target: buses, keys: ['params.rating'], state: null }).window('', null, 0, 1)).toMatchObject({ total: many.length, rows: [{ cells: ['0'] }] });
    expect(read).toHaveBeenCalledTimes(3);
  } finally { read.mockRestore(); }
});

it('lists connections by number, and what a run records at each time shown, sorted by it as it moves', async () => {
  const opened = await openTestCase(), [north, south] = opened.document.rows('buses'), [line] = opened.document.rows('devices');
  expect(await opened.table({ target: targetOf(line!), keys: ['ports.bus1', 'ports.bus2', 'params.R'], state: null }).window('', null, 0, 1))
    .toMatchObject({ rows: [{ cells: ['1', '2', '0.01'] }] });
  const rows = new Map([[north!.ref.id, 0], [south!.ref.id, 1]]), table = opened.table({ target: buses, keys: ['mon.Vm', 'mon.Va'], state: null });
  const shown = async () => (await table.window('', { column: 0, dir: 'asc' }, 0, 2)).rows.map(({ key, cells }) => [key, ...cells]);
  opened.frame({ target: buses, at: 0, outputs: ['Vm'], rows, values: Float64Array.of(1, 2) });
  expect(await shown()).toEqual([[north!.ref.id, '1', ''], [south!.ref.id, '2', '']]);
  opened.frame({ target: buses, at: 1, outputs: ['Vm'], rows, values: Float64Array.of(4, 3) });
  expect(await shown()).toEqual([[south!.ref.id, '3', ''], [north!.ref.id, '4', '']]);
  opened.frame({ target: buses, at: 1, outputs: ['Va', 'Vm'], rows: new Map(rows), values: Float64Array.of(9, 4, NaN, 3) });
  expect(await shown()).toEqual([[south!.ref.id, '3', ''], [north!.ref.id, '4', '9']]);
  opened.frame(null);
  expect((await shown()).flatMap(([, ...cells]) => cells)).toEqual(['', '', '', '']);
});
