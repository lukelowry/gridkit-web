import { expect, it } from 'vitest';
import ieee39 from '../../../library/cases/IEEE39/IEEE39.case.json';
import ieee39State from '../../../library/cases/IEEE39/states/IEEE39.state.json';
import wecc240 from '../../../library/cases/WECC240/WECC240.case.json';
import wecc240State from '../../../library/cases/WECC240/states/WECC240.state.json';
import { parseCase } from '../test/files.js';
import fixture from '../test/small.case.json';
import { testModels } from '../test/models.js';
import { stateFields, stateRow } from 'formats';
import { testDocument, testState } from '../test/inputs.js';

const open = (value: unknown) => testDocument(parseCase(JSON.stringify(value)), testModels);

for (const [owner, values] of [[ieee39, ieee39State], [wecc240, wecc240State]] as const) it(`${owner.header.case_name}: GridKit's own state fits its case`, () => {
  const document = open(owner), state = testState(values, owner);
  expect(state.issues).toEqual([]);
  const bus = document.rows('buses')[0]!;
  expect(stateRow(state.rows, document.address(bus.ref.id))).toEqual(values.buses[String(bus.value.number) as keyof typeof values.buses]);
  expect(stateRow(state.rows, document.address(document.rows('signals')[0]!.ref.id))).toBeUndefined();
});

it('reports missing and unmatched buses and indexes offline devices', () => {
  const state = testState({ header: {}, buses: { 99: { Vr: 1, Vi: 0 } }, devices: { 'line-1': { in_service: false } } });
  expect(state.issues).toEqual(['2 buses have no state.', 'State contains unknown buses, such as bus 99.']);
  expect(state.offline).toEqual(['line-1']);
});

it('gives the table each model\'s state as fields, and how many of its elements the state gives each', () => {
  const document = open(ieee39), state = testState(ieee39State, ieee39);
  const fields = stateFields(document, state, { collection: 'buses', class: 'Bus' });
  expect(fields.map(field => [field.id, field.label, field.kind, field.unit, field.presence])).toEqual([
    ['state.Vr', 'Voltage, real', 'number', 'p.u.', { present: 39, total: 39 }],
    ['state.Vi', 'Voltage, imaginary', 'number', 'p.u.', { present: 39, total: 39 }]]);
  const branch = stateFields(document, state, { collection: 'devices', class: 'Branch' });
  const count = document.rows('devices').filter(row => row.value.class === 'Branch').length;
  expect(branch.find(field => field.id === 'state.in_service')).toMatchObject({ kind: 'bool', presence: { present: count } });
  expect(branch.find(field => field.id === 'state.tap')?.presence.present).toBe(count);
  expect(stateFields(document, state, { collection: 'signals', class: 'Signal' })).toEqual([]);
});

it('matches rows by identifier in any order, one entry serving every device of its ID', () => {
  const [line, other] = fixture.devices;
  const owner = { ...fixture, devices: [line, { ...other, id: 'line-1' }] };
  const document = testDocument(parseCase(JSON.stringify(owner)));
  const state = testState({ devices: { 'line-1': { tap: 1, in_service: false } }, buses: { 2: { Vr: 2 }, 1: { Vr: 'one' } } }, owner);
  expect(document.rows('buses').map(row => stateRow(state.rows, document.address(row.ref.id)))).toEqual([{ Vr: 'one' }, { Vr: 2 }]);
  expect(document.rows('devices').map(row => stateRow(state.rows, document.address(row.ref.id)))).toEqual([{ tap: 1, in_service: false }, { tap: 1, in_service: false }]);
  expect(state.issues).toEqual([]);
  expect(stateFields(document, state, { collection: 'buses' }).find(field => field.id === 'state.Vr')).toMatchObject({ kind: null, presence: { present: 2, total: 2 } });
  expect(testState({ header: {} }).issues).toEqual(['No buses have state.']);
  expect(() => testState({ buses: { 1: 1 } })).toThrow('Expected an object');
});
