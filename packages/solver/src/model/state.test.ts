import { network } from './network.js';
import { expect, it } from 'vitest';
import ieee39 from '../../../../library/cases/IEEE39/IEEE39.case.json';
import ieee39State from '../../../../library/cases/IEEE39/states/IEEE39.state.json';
import wecc240 from '../../../../library/cases/WECC240/WECC240.case.json';
import wecc240State from '../../../../library/cases/WECC240/states/WECC240.state.json';
import { compile, compiledFile, parseCase } from '../../test/compile.js';
import { testModels } from '../../test/models.js';
import { stateFields, indexFile, readState, readPartition } from 'solver';
import { testDocument, testState } from '../../test/inputs.js';

const open = (value: unknown) => testDocument(network, parseCase(JSON.stringify(value)), testModels);

it('rejects invalid state inputs at compilation', () => {
  for (const source of [[], {}, { header: {}, buses: [] }, { header: {}, devices: { g: 1 } },
    { header: {}, devices: { branch_1_2_1: { tap: 0 } } }, { header: {}, devices: { branch_1_39_1: { in_service: 'yes' } } }])
    expect(() => compile('state', source, ieee39)).toThrow();
});

it('binds states and partitions to case contents, independent of the file name', async () => {
  const owner = await indexFile(compiledFile('test.case.msgpack', wecc240));
  await expect(readState(compiledFile('test.state.msgpack', ieee39State, ieee39), owner)).rejects.toThrow('another case');
  await expect(readPartition(compiledFile('test.partition.msgpack', { name: 'All', internal: [1, 2] }), owner)).rejects.toThrow('another case');
});

for (const [fixture, values] of [[ieee39, ieee39State], [wecc240, wecc240State]] as const) it(`${fixture.header.case_name}: GridKit's own state fits its case`, async () => {
  const document = open(fixture), state = await testState(values, fixture);
  expect(state.issues).toEqual([]);
  const bus = document.rows('buses')[0]!;
  expect(state.read(document.address(bus.ref.id))).toEqual(values.buses[String(bus.value.number) as keyof typeof values.buses]);
  expect(state.read(document.address(document.rows('signals')[0]!.ref.id))).toBeUndefined();
});

it('reports missing and unmatched buses and indexes offline devices', async () => {
  const state = await testState({ header: {}, buses: { 99: { Vr: 1, Vi: 0 } }, devices: { 'line-1': { in_service: false } } });
  expect(state.issues).toEqual(['2 buses have no state.', 'State contains unknown buses, such as bus 99.']);
  expect(state.offline).toEqual(['line-1']);
});

it('gives the table each model\'s state as fields, and how many of its elements the state gives each', async () => {
  const document = open(ieee39), state = await testState(ieee39State, ieee39);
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
