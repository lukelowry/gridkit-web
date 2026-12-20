import { network } from './network.js';
import { emptyCase, testDocument, testState } from '../test/inputs.js';
import { busMonitors, mappedMonitors, monitorClasses, monitoredOutputs, monitorsOf } from './monitors.js';
import { parseCase } from '../test/compile.js';
import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { testModels } from '../test/models.js';
import { stateFields, targetKey } from 'formats';
import { Models, modelsSchema } from './models.js';

const loadCase = (name: string) => parseCase(readFileSync(new URL(`../../../library/cases/${name}/${name}.case.json`, import.meta.url), 'utf8'));
const ieee39 = loadCase('IEEE39');

for (const fixture of [ieee39, loadCase('WECC240')]) it(`${fixture.header.case_name}: records each bus once`, () => {
  const document = testDocument(network, fixture, testModels);
  const { channels, monitored_variables } = monitorsOf(document, []);
  expect(monitored_variables).toEqual({ Bus: { '*': ['Va', 'Vm'] }, Genrou: { '*': ['omega'] } });
  expect(channels.filter(channel => channel.output === 'Vm')).toHaveLength(fixture.buses.length);
  expect(new Set(channels.map(channel => channel.column)).size).toBe(channels.length);
});

it('names each recorded output as GridKit names its column, under Bus for every bus class', () => {
  const document = testDocument(network, { ...emptyCase(), buses: [
    { class: 'Bus', number: 1, name: 'same, display name', params: {} },
    { class: 'BusInfinite', number: 2, name: 'same, display name', params: {} },
  ] }, testModels);
  const { channels, monitored_variables } = monitorsOf(document, []);
  expect(channels.map(channel => channel.column)).toEqual(['Bus_1_Va', 'Bus_1_Vm', 'Bus_2_Va', 'Bus_2_Vm']);
  expect(monitored_variables).toEqual({ Bus: { '*': ['Va', 'Vm'] } });
  const mixed = monitorsOf(document, [{ collection: 'buses', class: 'BusInfinite', output: 'Vr' }]);
  expect(mixed.monitored_variables.Bus).toEqual({ '*': ['Va', 'Vm'], '2': ['Va', 'Vm', 'Vr'] });
  expect(mixed.channels.filter(c => c.output === 'Vr')).toMatchObject([{ row: 1, column: 'Bus_2_Vr' }]);
});

it('derives the defaults from model outputs without inspecting each device', () => {
  const document = testDocument(network, ieee39, testModels);
  const outputs = monitoredOutputs(document);
  expect(outputs.get(targetKey({ collection: 'buses' }))).toEqual(new Set(['Va', 'Vm']));
  expect(outputs.get(targetKey({ collection: 'devices', class: 'Branch' }))).toEqual(new Set());
  expect(outputs.get(targetKey({ collection: 'devices', class: 'Genrou' }))).toEqual(new Set(['omega']));
});

it('records what the views read of the elements they name, and only outputs their models have', () => {
  const document = testDocument(network, ieee39, testModels);
  const { channels, monitored_variables } = monitorsOf(document,
    [{ collection: 'devices', class: 'Branch', output: 'p1' }, { collection: 'devices', class: 'Branch', output: 'nothing' }]);
  const branches = ieee39.devices.filter(row => row.class === 'Branch');
  expect(channels.filter(channel => channel.output === 'p1').map(channel => channel.element.id).sort())
    .toEqual(document.rows('devices').filter(row => row.value.class === 'Branch').map(row => row.ref.id).sort());
  expect(channels.filter(channel => channel.output === 'p1')).toHaveLength(branches.length);
  expect(channels.some(channel => channel.output === 'nothing')).toBe(false);
  expect(monitored_variables.Branch).toEqual({ '*': ['p1'] });
  expect(monitored_variables.Genrou).toEqual({ '*': ['omega'] });
});

it('respects explicit solver selections, exclusions and case-sensitive variable names', () => {
  const document = testDocument(network, ieee39, testModels);
  const selection = { Bus: { '*': ['Vr'], '1': [], '2': ['Vi'] } };
  const { channels, monitored_variables } = monitorsOf(document, [{ collection: 'devices', output: 'omega' }], selection);
  expect(monitored_variables).toEqual(selection);
  expect(channels.map(c => c.column)).toEqual(ieee39.buses.filter(b => b.number !== 1).map(b => 'Bus_' + b.number + (b.number === 2 ? '_Vi' : '_Vr')));
  expect(monitorsOf(document, [], { Bus: { '*': ['vr'] } }).channels).toEqual([]);
  expect(() => monitorsOf(document, [], { Bus: { '*': 'Vm' } })).toThrow('monitored_variables');
});

it('offers every monitor in the case and edits class settings without losing per-ID choices', () => {
  const document = testDocument(network, ieee39, testModels);
  const wanted = [{ collection: 'devices', class: 'Branch', output: 'p1' }] as const;
  const choices = (selection?: unknown) => monitorClasses(document, wanted, selection).groups;
  const classes = choices();
  expect(classes.find(c => c.scope === 'Genrou')!.variables.find(v => v.name === 'omega')?.checked).toBe(true);
  const branch = classes.find(c => c.scope === 'Branch')!;
  expect(branch.variables.map(v => v.name)).toEqual(testModels.get('Branch')!.monitors.map(v => v.name));
  expect(branch.variables.find(v => v.name === 'p1')!.toggle!()).toEqual({ Bus: { '*': ['Va', 'Vm'] }, Genrou: { '*': ['omega'] } });

  const selected = { Bus: { '*': ['Vm'], '1': ['Va'], '2': [] }, Other: { '*': ['unknown'] } };
  const voltage = choices(selected)[0]!.variables.find(v => v.name === 'Vm')!;
  expect(voltage.checked).toBe('mixed');
  const all = voltage.toggle!();
  expect(all).toEqual({ ...selected, Bus: { '*': ['Vm'], '1': ['Va', 'Vm'], '2': ['Vm'] } });
  expect(selected.Bus['1']).toEqual(['Va']);
  const off = choices(all)[0]!.variables.find(v => v.name === 'Vm')!.toggle!();
  expect(off).toEqual({ ...selected, Bus: { '1': ['Va'], '2': [] } });
  expect(monitorsOf(document, wanted, off).channels.map(c => c.column)).toEqual(['Bus_1_Va']);
  const invalid = monitorClasses(document, [], { Bus: { '*': 'Vm' } });
  expect(invalid.valid).toBe(false);
  const magnitude = invalid.groups[0]!.variables.find(v => v.name === 'Vm');
  expect(magnitude).toBeDefined();
  expect(magnitude!.toggle).toBeUndefined();
});

it('refuses identifiers a recording cannot hold', () => {
  const value = ieee39;
  const document = testDocument(network, { ...value, devices: value.devices.map(row =>
    row.class === 'Genrou' ? { ...row, id: 'a,b' } : row) }, testModels);
  expect(() => monitorsOf(document, [])).toThrow('a,b');
});

it('keeps explicit solver settings even when the model registry is unavailable', () => {
  const document = testDocument(network, ieee39);
  const selection = { Genrou: { '*': ['omega'] } };
  expect(monitorsOf(document, [], selection)).toEqual({ channels: [], monitored_variables: selection });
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
  const document = testDocument(network, parseCase(JSON.stringify(owner)), models);
  const target = { collection: 'devices', class: 'SensorForTest' } as const;
  const record = document.rows('devices')[0]!, signal = document.find('signals', 3)!;
  expect(record.value.ports).toEqual({ terminal: document.find('buses', 1), drive: document.find('signals', 2), result: signal });
  expect(document.ports(target).drive?.direction).toBe('in');
  expect(document.ports(target).result?.direction).toBe('out');
  expect(document.signalOutputCount(signal)).toBe(1);
  expect(document.fields(target).find(field => field.id === 'params.gain')).toMatchObject({ label: 'Input gain', kind: 'number', unit: 'V/A' });
  const state = await testState({ header: {}, devices: { probe: { offset: 0.25 } } }, owner);
  expect(stateFields(document, state, target)).toMatchObject([{ id: 'state.offset', label: 'Starting offset', kind: 'number', unit: 'V' }]);
  const recording = monitorsOf(document, [{ ...target, output: 'reading' }]);
  expect(recording.channels.at(-1)).toMatchObject({ column: 'SensorForTest_probe_reading', element: record.ref, unit: 'V', description: 'Observed reading' });
});

it('counts wildcard overrides and sparse selections exactly without constructing a channel per bus', () => {
  const document = testDocument(network, ieee39, testModels);
  const selected = busMonitors(document, [39, 1, 39]);
  expect(selected).toEqual({ Bus: { 1: ['Va', 'Vm'], 39: ['Va', 'Vm'] } });
  expect(() => busMonitors(document, [9000])).toThrow('9000');
  expect(() => busMonitors(document, [])).toThrow('at least one bus');
  const mapped = mappedMonitors(document, [{ collection: 'buses', output: 'Vm' }]);
  expect(mapped).toEqual({ Bus: { '*': ['Vm'] } });
  for (const selection of [undefined, selected, mapped, { Bus: { '*': ['Va'], 1: ['Vm', 'Va'], 2: [] } }]) {
    const { columns, headerBytes } = monitorClasses(document, [], selection);
    const { channels } = monitorsOf(document, [], selection);
    expect(columns).toBe(channels.length);
    expect(headerBytes).toBe(channels.reduce((n, c) => n + JSON.stringify(c.column).length + 1, 0));
  }
});
