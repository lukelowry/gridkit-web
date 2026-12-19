import { network } from '../../src/model/network.js';
import { expect, it } from 'vitest';
import ieee39 from '../../../../library/cases/IEEE39/IEEE39.case.json';
import ieee39State from '../../../../library/cases/IEEE39/states/IEEE39.state.json';
import wecc240 from '../../../../library/cases/WECC240/WECC240.case.json';
import wecc240State from '../../../../library/cases/WECC240/states/WECC240.state.json';
import { parseCase } from '../../src/model/case.js';
import { decodeInput } from '../../src/model/messagepack.js';
import { testModels } from '../models.js';
import { CaseDocument, stateFields, stateOf } from 'solver';
import { parseState, stateIssues } from '../../src/model/state.js';

const open = (value: unknown) => new CaseDocument(network, parseCase(JSON.stringify(value)), testModels);

it('reads a state file where it lies: frozen, never copied, its groups present', () => {
  const state = parseState({ header: { format_version: 0.2 }, buses: { 1: { Vr: 1.02, Vi: -0.1 } } });
  expect(state.buses['1']).toEqual({ Vr: 1.02, Vi: -0.1 });
  expect(state.devices).toEqual({});
  expect(Object.isFrozen(state.buses['1'])).toBe(true);
  for (const [text, message] of [['{', 'The state file does not contain valid JSON.'], ['[]', 'state: Expected an object.'],
    ['{"buses":{}}', 'header: Expected an object.'], ['{"header":{},"buses":[]}', 'buses: Expected an object.'],
    ['{"header":{},"devices":{"g":1}}', 'devices.g: Expected an object.'], ['{"header":{},"buses":{"1":{"Vr":1e999}}}', 'Expected a finite number.']] as const)
    expect(() => parseState(decodeInput(text, 'state')), text).toThrow(message);
});

for (const [fixture, values] of [[ieee39, ieee39State], [wecc240, wecc240State]] as const) it(`${fixture.header.case_name}: GridKit's own state fits its case`, () => {
  const document = open(fixture), state = parseState(values);
  expect(stateIssues(document, state)).toEqual([]);
  const bus = document.rows('buses')[0]!;
  expect(stateOf(state, bus)).toEqual(values.buses[String(bus.value.number) as keyof typeof values.buses]);
  expect(stateOf(state, document.rows('signals')[0]!)).toBeUndefined();
});

it('says which buses a state leaves flat, which entries name no element, and which values a model refuses', () => {
  const document = open(ieee39), { buses, devices } = ieee39State as { buses: Record<string, unknown>; devices: Record<string, unknown> };
  const { '1': _first, '2': _second, ...most } = buses;
  const issues = stateIssues(document, parseState({ header: {}, buses: { ...most, 99999: { Vr: 1, Vi: 0 } },
    devices: { ...devices, branch_1_2_1: { tap: 0 }, branch_1_39_1: { in_service: 'yes' }, nowhere: {} } }));
  expect(issues.map(issue => issue.message)).toEqual([
    '2 buses have no state.',
    '2 entries name no element of this case, such as bus 99999.',
    'Branch branch_1_2_1, tap: Tap ratio must be greater than zero. (2 values in all)',
  ]);
  expect(issues[0]!.ref).toEqual(document.rows('buses')[0]!.ref);
  expect(issues[1]!.ref).toBeNull();
});

it('gives the table each model\'s state as fields, and how many of its elements the state gives each', () => {
  const document = open(ieee39), state = parseState(ieee39State);
  const fields = stateFields(document, state, { collection: 'buses', class: 'Bus' });
  expect(fields.map(field => [field.id, field.label, field.kind, field.unit, field.presence])).toEqual([
    ['state.Vr', 'Voltage, real', 'number', 'p.u.', { present: 39, total: 39 }],
    ['state.Vi', 'Voltage, imaginary', 'number', 'p.u.', { present: 39, total: 39 }]]);
  expect(stateFields(document, state, { collection: 'buses', class: 'Bus' })).toBe(fields);
  const branch = stateFields(document, state, { collection: 'devices', class: 'Branch' });
  const count = document.rows('devices').filter(row => row.value.class === 'Branch').length;
  expect(branch.find(field => field.id === 'state.in_service')).toMatchObject({ kind: 'bool', presence: { present: count } });
  expect(branch.find(field => field.id === 'state.tap')?.presence.present).toBe(count);
  expect(stateFields(document, state, { collection: 'signals', class: 'Signal' })).toEqual([]);
});
