import { testDocument, testState } from 'formats/test/inputs.ts';
import { testModels } from 'formats/test/models.ts';
import { stateFields, type CaseDocument } from 'formats';
import { Data, field } from 'latkit';
import { loadTestLatkit } from 'solver/test/latkit.ts';
import { beforeAll, expect, it } from 'vitest';
import fixture from 'formats/test/small.case.json';
import { caseColumns, heldColumns, stateColumns } from './columns.js';
import { dataset, refOf, rowsOf, tableOf, targetOfTable } from './tables.js';

beforeAll(loadTestLatkit);
/** Every table of `document` in latkit, as the network could read it. */
function project(document: CaseDocument) {
  const data = new Data(dataset);
  for (const table of new Set(['Signal', 'Bus', ...document.targets.map(tableOf)])) {
    if (!table) continue;
    const names = document.fields(targetOfTable(table)).map(field => field.id).filter(name => name !== 'uuid');
    const { ids, fields } = caseColumns(document, table, names, 0, Infinity);
    data.replace(table, ids, fields);
  }
  return data;
}

it('keys rows by element identity and leaves unresolved connections unwired', () => {
  const document = testDocument(fixture), data = project(document);
  const [north, south] = document.rows('buses'), [line] = document.rows('devices'), [signal] = document.rows('signals');
  expect(data.describe().tables.map(table => table.name)).toEqual(['Branch', 'Bus', 'FutureDevice', 'Signal']);
  expect(data.query({ of: 'Bus', select: {} }).ids).toEqual([north!.ref.id, south!.ref.id]);
  expect(data.get('Branch', line!.ref.id, 'ports.bus1')).toBe(north!.ref.id);
  expect(data.get('Bus', north!.ref.id, 'params.kv')).toBe(230);
  expect(data.query({ of: 'Branch', select: { kv: field('params.kv').of('ports.bus1') } }).fields.kv).toEqual(Float64Array.of(230));
  expect(data.get('Bus', north!.ref.id, 'placement.geographic.longitude')).toBe(-90.1);
  expect(data.get('Bus', north!.ref.id, 'placement.network.x')).toBeNull();
  expect(refOf({ table: 'Branch', id: line!.ref.id })).toEqual(line!.ref);
  expect(refOf({ table: 'Signal', id: signal!.ref.id })).toEqual(signal!.ref);
  const future = document.rows('devices')[1]!.ref;
  expect(rowsOf(document, future)).toEqual([{ data: 'case', table: 'FutureDevice', ids: [future.id] }]);
  // Beside another class that joins two buses, the network draws both from one table.
  const mixed = testDocument({ ...fixture, devices: [fixture.devices[0], { ...fixture.devices[0], id: 'dc-1', class: 'Vhvdc1' }] });
  expect(mixed.rows('devices').flatMap(({ ref }) => rowsOf(mixed, ref).map(({ table }) => table))).toEqual(['branches', 'branches']);
  expect(rowsOf(document, line!.ref)).toMatchObject([{ table: 'Branch' }]);
  const ambiguous = testDocument({ ...fixture, buses: [fixture.buses[0]!, ...fixture.buses] }), unresolved = project(ambiguous);
  expect(unresolved.get('Branch', ambiguous.rows('devices')[0]!.ref.id, 'ports.bus1')).toBeNull();
  data.destroy(); unresolved.destroy();
});

it('keeps text and flags as they are, and leaves out a field of several kinds', () => {
  const [first, second] = fixture.buses;
  const document = testDocument({ ...fixture, buses: [{ ...first, params: { kv: 230, note: 'First', enabled: false } }, { ...second, params: { kv: 'unknown' } }] });
  const data = project(document), [north, south] = document.rows('buses');
  expect(['params.note', 'params.enabled'].map(name => data.get('Bus', north!.ref.id, name))).toEqual(['First', false]);
  expect(['params.note', 'params.enabled'].map(name => data.get('Bus', south!.ref.id, name))).toEqual([null, null]);
  expect(data.describe().tables.find(table => table.name === 'Bus')!.fields.map(field => field.name)).not.toContain('params.kv');
  data.destroy();
});

it('resolves device signal ports, and a branch end the case leaves out as none', () => {
  const document = testDocument({ ...fixture, devices: [
    { class: 'Ieeet1', id: 'exciter', ports: { bus: 1, efd: 0 }, params: {} },
    { ...fixture.devices[0], id: 'spur', ports: { bus1: 1 } },
  ], signals: [{ signal_id: 0, name: 'Control' }] }, testModels);
  const data = project(document), signal = document.rows('signals')[0]!.ref, [exciter, spur] = document.rows('devices');
  expect(data.get('Ieeet1', exciter!.ref.id, 'ports.efd')).toBe(signal.id);
  expect(data.get('Signal', signal.id, 'name')).toBe('Control');
  expect(data.get('Branch', spur!.ref.id, 'ports.bus2')).toBeNull();
  data.destroy();
});

it('gives what the page holds without a row, and names the rest', () => {
  const document = testDocument(fixture), all = (table: string, names: string[]) => caseColumns(document, table, names, 0);
  const place = ['placement.geographic.longitude', 'placement.geographic.latitude'], ends = ['ports.bus1', 'ports.bus2'];
  for (const [table, names] of [['Bus', [...place, 'number', 'name', 'class', 'params.kv']], ['Branch', [...ends, 'class']]] as const) {
    const { ids, fields, missing } = heldColumns(document, table, names, 0);
    expect({ ids, fields }).toEqual(all(table, [...names]));
    expect(missing).toEqual([]);
  }
  expect(heldColumns(document, 'Bus', ['number', 'displayLabel'], 0)).toMatchObject({ missing: ['displayLabel'], fields: { number: new Float64Array([1, 2]) } });
  expect(heldColumns(document, 'FutureDevice', ['params.gain'], 0).missing).toEqual(['params.gain']);
});

it('says which buses have a device of a class, at them or between them', () => {
  const generator = (id: string, bus: number) => ({ class: 'Genrou', id, ports: { bus }, params: {} }), names = ['devices.Genrou', 'devices.Branch', 'devices.Gensal'];
  const document = testDocument({ ...fixture, devices: [fixture.devices[0], generator('a', 2), generator('b', 2), generator('lost', 9)] }, testModels);
  expect(heldColumns(document, 'Bus', names, 0)).toMatchObject({ missing: [], fields: {
    'devices.Genrou': Uint8Array.of(0, 1), 'devices.Branch': Uint8Array.of(1, 1), 'devices.Gensal': Uint8Array.of(0, 0) } });
});

it('joins a state to the case by element, with nothing for one it leaves out', async () => {
  const document = testDocument(fixture), state = await testState({ header: {}, buses: { 2: { Vr: 1.05 } } });
  const { fields } = stateColumns(document, state, stateFields(document, state, { collection: 'buses' }), 'Bus', ['state.Vr', 'state.Vi'], 0);
  expect(fields).toEqual({ 'state.Vr': new Float64Array([NaN, 1.05]) });
});
