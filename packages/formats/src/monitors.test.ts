// @vitest-environment node
import { emptyCase, testDocument, testState } from '../test/inputs.js';
import { monitorClasses, monitoredOutputs, monitorsOf, recordableOutputs } from './monitors.js';
import { parseCase } from '../test/files.js';
import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { testModels } from '../test/models.js';
import { stateFields, targetKey } from 'formats';
import { Models, modelsSchema } from './models.js';

const loadCase = (name: string) => parseCase(readFileSync(new URL(`../../../library/cases/${name}/${name}.case.json`, import.meta.url), 'utf8'));
const ieee39 = loadCase('IEEE39');

for (const fixture of [ieee39, loadCase('WECC240')]) it(`${fixture.header.case_name}: records each bus once`, () => {
  const document = testDocument(fixture, testModels);
  expect(monitorsOf(document, [])).toEqual({ Bus: { '*': ['Va', 'Vm'] }, Genrou: { '*': ['omega'] } });
  expect(monitorClasses(document, [], undefined).columns)
    .toBe(2 * fixture.buses.length + fixture.devices.filter(device => device.class === 'Genrou').length);
});

it('selects every bus class under Bus, as GridKit does', () => {
  const document = testDocument({ ...emptyCase(), buses: [
    { class: 'Bus', number: 1, name: 'same, display name', params: {} },
    { class: 'BusInfinite', number: 2, name: 'same, display name', params: {} },
  ] }, testModels);
  expect(monitorsOf(document, [])).toEqual({ Bus: { '*': ['Va', 'Vm'] } });
  const mixed = monitorsOf(document, [{ collection: 'buses', class: 'BusInfinite', output: 'Vr' }]);
  expect(mixed.Bus).toEqual({ '*': ['Va', 'Vm', 'Vr'] });
  expect(monitorClasses(document, [], mixed).columns).toBe(6);
});

it('derives the defaults from model outputs without inspecting each device', () => {
  const document = testDocument(ieee39, testModels);
  const outputs = monitoredOutputs(document);
  expect(outputs.get(targetKey({ collection: 'buses' }))).toEqual(new Set(['Va', 'Vm']));
  expect(outputs.get(targetKey({ collection: 'devices', class: 'Branch' }))).toEqual(new Set());
  expect(outputs.get(targetKey({ collection: 'devices', class: 'Genrou' }))).toEqual(new Set(['omega']));
});

it('records what is mapped of the elements they name, and only outputs their models have', () => {
  const document = testDocument(ieee39, testModels);
  const selection = monitorsOf(document,
    [{ collection: 'devices', class: 'Branch', output: 'p1' }, { collection: 'devices', class: 'Branch', output: 'nothing' }]);
  expect(selection.Branch).toEqual({ '*': ['p1'] });
  // The solver's own models decide what it can record.
  const limited = new Models([{ ...testModels.get('Branch')!, monitors: [] }]);
  expect(monitorsOf(document, [{ collection: 'devices', class: 'Branch', output: 'p1' }], undefined, limited)).toEqual({ Bus: { '*': ['Va', 'Vm'] } });
  expect(selection.Genrou).toEqual({ '*': ['omega'] });
});

it('respects explicit solver selections, exclusions and case-sensitive variable names', () => {
  const document = testDocument(ieee39, testModels);
  const selection = { Bus: { '*': ['Vr'], '1': [], '2': ['Vi'] } };
  expect(monitorsOf(document, [], selection)).toEqual(selection);
  // What is mapped is recorded all the same, of every element.
  expect(monitorsOf(document, [{ collection: 'devices', class: 'Genrou', output: 'omega' }, { collection: 'buses', output: 'Vm' }], selection))
    .toEqual({ Bus: { '*': ['Vm', 'Vr'], '1': ['Vm'], '2': ['Vi', 'Vm'] }, Genrou: { '*': ['omega'] } });
  const { columns, groups } = monitorClasses(document, [], selection);
  expect(columns).toBe(ieee39.buses.length - 1);
  expect(groups[0]!.variables.flatMap(({ name, checked }) => checked ? [[name, checked]] : [])).toEqual([['Vr', 'mixed'], ['Vi', 'mixed']]);
  for (const none of [{}, { Bus: { '*': ['vr'] } }, { Other: { '*': ['Vm'] } }])
    expect(() => monitorsOf(document, [], none)).toThrow('Select at least one signal.');
  expect(() => monitorsOf(document, [], { Bus: { '*': 'Vm' } })).toThrow('Invalid monitors.');
});

it('offers every monitor in the case and edits class settings without losing per-ID choices', () => {
  const document = testDocument(ieee39, testModels);
  const wanted = [{ collection: 'devices', class: 'Branch', output: 'p1' }] as const;
  const choices = (selection?: unknown) => monitorClasses(document, wanted, selection).groups;
  const classes = choices();
  expect(classes.find(c => c.scope === 'Genrou')!.variables.find(v => v.name === 'omega')?.checked).toBe(true);
  const branch = classes.find(c => c.scope === 'Branch')!;
  expect(branch.variables.map(v => v.name)).toEqual(testModels.get('Branch')!.monitors.map(v => v.name));
  // One that is mapped stays, and a choice of another does not make it the solver file's own.
  expect(branch.variables.find(v => v.name === 'p1')).toMatchObject({ checked: true, wanted: true, toggle: undefined });
  expect(branch.variables.find(v => v.name === 'q1')!.toggle!()).toEqual({ Bus: { '*': ['Va', 'Vm'] }, Genrou: { '*': ['omega'] }, Branch: { '*': ['q1'] } });

  const selected = { Bus: { '*': ['Vm'], '1': ['Va'], '2': [] }, Other: { '*': ['unknown'] } };
  const voltage = choices(selected)[0]!.variables.find(v => v.name === 'Vm')!;
  expect(voltage.checked).toBe('mixed');
  const all = voltage.toggle!();
  expect(all).toEqual({ ...selected, Bus: { '*': ['Vm'], '1': ['Va', 'Vm'], '2': ['Vm'] } });
  expect(selected.Bus['1']).toEqual(['Va']);
  const off = choices(all)[0]!.variables.find(v => v.name === 'Vm')!.toggle!();
  expect(off).toEqual({ ...selected, Bus: { '1': ['Va'], '2': [] } });
  expect(monitorClasses(document, [], off).columns).toBe(1);
  expect(monitorClasses(document, wanted, off).columns).toBe(1 + document.count({ collection: 'devices', class: 'Branch' }));
  const invalid = monitorClasses(document, [], { Bus: { '*': 'Vm' } });
  expect(invalid.selection).toBeUndefined();
  const magnitude = invalid.groups[0]!.variables.find(v => v.name === 'Vm');
  expect(magnitude).toBeDefined();
  expect(magnitude!.toggle).toBeUndefined();
});

it('refuses two monitored elements under one identifier, and only those', () => {
  const [first, second, ...rest] = ieee39.buses;
  const document = testDocument({ ...ieee39, buses: [first!, { ...second!, number: first!.number }, ...rest] }, testModels);
  expect(() => monitorsOf(document, [])).toThrow('GridKit cannot record two elements under one identifier.');
  const selection = { Bus: { '*': ['Vm'], [first!.number]: [] } };
  expect(monitorsOf(document, [], selection)).toEqual(selection);
});

it('reads the fields, native connections and recording of a newly declared device', async () => {
  const models = new Models(modelsSchema.parse([{
    class: 'SensorForTest', description: 'Signal sensor',
    parameters: [{ name: 'gain', units: 'V/A', symbol: 'G', description: 'Input gain' }],
    buses: [{ name: 'terminal', description: 'Measured bus' }], inputs: [{ name: 'drive', description: 'Drive signal' }],
    outputs: [{ name: 'result', description: 'Result signal' }],
    initial_values: [{ name: 'offset', units: 'V', description: 'Starting offset' }],
    monitors: [{ name: 'reading', units: 'V', description: 'Observed reading' }],
  }]));
  const owner = { ...emptyCase(),
    buses: [{ class: 'Bus', name: 'A', number: 1, params: {} }],
    signals: [{ signal_id: 2, name: 'Drive' }, { signal_id: 3, name: 'Result' }],
    devices: [{ class: 'SensorForTest', id: 'probe', params: { gain: 2 }, ports: { terminal: 1, drive: 2, result: 3 } }],
  };
  const document = testDocument(parseCase(JSON.stringify(owner)), models);
  const target = { collection: 'devices', class: 'SensorForTest' } as const;
  const record = document.rows('devices')[0]!, signal = document.find('signals', 3)!;
  expect(record.value.ports).toEqual({ terminal: document.find('buses', 1), drive: document.find('signals', 2), result: signal });
  expect(document.ports(target).drive?.direction).toBe('in');
  expect(document.ports(target).result?.direction).toBe('out');
  expect(document.fields(target).find(field => field.id === 'params.gain')).toMatchObject({ label: 'Input gain', kind: 'number', unit: 'V/A' });
  const state = await testState({ header: {}, devices: { probe: { offset: 0.25 } } }, owner);
  expect(stateFields(document, state, target)).toMatchObject([{ id: 'state.offset', label: 'Starting offset', kind: 'number', unit: 'V' }]);
  expect(monitorsOf(document, [{ ...target, output: 'reading' }]).SensorForTest).toEqual({ '*': ['reading'] });
  expect(recordableOutputs(target, models)).toEqual([{ name: 'reading', units: 'V', description: 'Observed reading' }]);
});

it('counts wildcard overrides and sparse selections exactly', () => {
  const document = testDocument(ieee39, testModels), buses = ieee39.buses.length;
  for (const [selection, columns] of [
    [{ Bus: { 1: ['Va', 'Vm'], 39: ['Va', 'Vm'] } }, 4], [{ Bus: { '*': ['Vm'] } }, buses],
    [{ Bus: { '*': ['Va'], 1: ['Vm', 'Va'], 2: [] } }, buses], [{ Bus: { 1: ['Vm'], missing: ['Vm'], '01': ['Vm'] } }, 1],
  ] as const) expect(monitorClasses(document, [], selection).columns).toBe(columns);
});
