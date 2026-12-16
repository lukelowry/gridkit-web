import { network } from '../../src/model/network.js';
import { parseState } from '../../src/model/state.js';
import { monitoredOutputs } from '../../src/model/recording.js';
import { createCase, parseCase } from '../../src/model/case.js';
import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { testModels } from '../models.js';
import { CaseDocument, stateFields, targetKey } from 'solver';
import { Models, modelsSchema } from '../../src/model/models.js';
import { compile } from '../../src/model/compile.js';

const loadCase = (name: string) => parseCase(readFileSync(new URL(`../../../../library/cases/${name}/${name}.case.json`, import.meta.url), 'utf8'));
const ieee39 = loadCase('IEEE39');

for (const fixture of [ieee39, loadCase('WECC240')]) it(`${fixture.header.case_name}: a compiled case keeps its native connections and values`, async () => {
  const document = new CaseDocument(network, fixture, testModels);
  const { channels, file } = compile(document, []);
  const text = await (await file.open()).text(), captured = parseCase(text);
  for (const collection of ['buses', 'devices', 'signals'] as const) {
    const native = (rows: readonly unknown[]) => rows.map(row => {
      // GridKit is told what to record and what to call it; geographic placement is presentation data.
      const { $ui, extension, mon, name, ...value } = row as Record<string, unknown>;
      return value;
    });
    expect(native(captured[collection]!)).toEqual(native(fixture[collection]!));
  }
  expect(text).not.toContain('$ui');
  // GridKit's real and integer fields stay what its parser expects.
  expect(text).toMatch(/"kv":\s*\d+\.\d/);
  expect(channels.filter(channel => channel.output === 'Vm')).toHaveLength(fixture.buses.length);
  expect(new Set(channels.map(channel => channel.column)).size).toBe(channels.length);
});

it('names each recorded output as GridKit names its column, under Bus for every bus class', async () => {
  const document = new CaseDocument(network, { ...createCase(), buses: [
    { class: 'Bus', number: 1, name: '', params: {} },
    { class: 'BusInfinite', number: 2, name: '', params: {} },
  ] }, testModels);
  const { channels, file } = compile(document, []);
  expect(channels.map(channel => channel.column)).toEqual(['Bus_1_Va', 'Bus_1_Vm', 'Bus_2_Va', 'Bus_2_Vm']);
  const buses = JSON.parse(await (await file.open()).text()).buses;
  expect(buses.map((bus: { name: string; mon: string[] }) => [bus.name, bus.mon])).toEqual([['1', ['Va', 'Vm']], ['2', ['Va', 'Vm']]]);
});

it('tells what a case itself monitors of a class: every bus its voltage, any other element what its mon names', () => {
  const document = new CaseDocument(network, { ...createCase(), buses: [{ class: 'Bus', number: 1, name: '', params: {}, mon: ['vr'] }],
    devices: [{ ...ieee39.devices.find(row => row.class === 'Branch')!, mon: ['p1'] }] }, testModels);
  const outputs = monitoredOutputs(document);
  expect(outputs.get(targetKey({ collection: 'buses' }))).toEqual(new Set(['Va', 'Vm', 'Vr']));
  expect(outputs.get(targetKey({ collection: 'buses', class: 'Bus' }))).toEqual(new Set(['Va', 'Vm', 'Vr']));
  expect(outputs.get(targetKey({ collection: 'devices' }))).toEqual(new Set(['p1']));
  expect(outputs.get(targetKey({ collection: 'devices', class: 'Branch' }))).toEqual(new Set(['p1']));
});

it('records what the views read of the elements they name, and only outputs their models have', async () => {
  const document = new CaseDocument(network, ieee39, testModels);
  const { channels, file } = compile(document,
    [{ collection: 'devices', class: 'Branch', output: 'p1' }, { collection: 'devices', class: 'Branch', output: 'nothing' }]);
  const branches = ieee39.devices.filter(row => row.class === 'Branch');
  expect(channels.filter(channel => channel.output === 'p1').map(channel => channel.element.id).sort())
    .toEqual(document.rows('devices').filter(row => row.value.class === 'Branch').map(row => row.ref.id).sort());
  expect(channels.filter(channel => channel.output === 'p1')).toHaveLength(branches.length);
  expect(channels.some(channel => channel.output === 'nothing')).toBe(false);
  // A machine reads no branch's output.
  const devices = JSON.parse(await (await file.open()).text()).devices as { class: string; mon: string[] }[];
  expect(devices.filter(row => row.class === 'Genrou').every(row => !row.mon.includes('p1'))).toBe(true);
});

it('names the case file for its document and what is recorded of it, so another run of the same case sends nothing new', () => {
  const document = new CaseDocument(network, ieee39, testModels), first = compile(document, []);
  expect(first.file.name).toMatch(/^[0-9a-f-]{36}\.case\.json$/);
  expect(compile(document, [])).toBe(first);
  // GridKit reads what to record from the case file, so another recording is another file; so is another case.
  expect(compile(document, [{ collection: 'devices', class: 'Branch', output: 'p1' }]).file.name).not.toBe(first.file.name);
  expect(compile(new CaseDocument(network, ieee39, testModels), []).file.name).not.toBe(first.file.name);
});

it('refuses identifiers a recording cannot hold', () => {
  const value = ieee39;
  const document = new CaseDocument(network, { ...value, devices: value.devices.map(row =>
    row.class === 'Genrou' ? { ...row, id: 'a,b' } : row) }, testModels);
  expect(() => compile(document, [])).toThrow('a,b');
});

it('preserves unsupported devices and explicit monitors for solver-side validation', async () => {
  const device = { class: 'UnknownDevice', id: 'future', params: { gain: 2 }, ports: { bus: 1 }, mon: ['futureOutput'] };
  const offline = new CaseDocument(network, { ...ieee39, devices: [device] });
  for (const document of [offline, offline.withModels(testModels)]) {
    const { channels, file } = compile(document, []);
    expect(channels.some(channel => channel.output === 'Vm')).toBe(true);
    expect(channels.some(channel => channel.output === 'futureOutput')).toBe(false);
    expect(parseCase(await (await file.open()).text()).devices).toEqual([device]);
  }
});

it('honors native monitors without adding device speed, and keeps bus monitor spelling canonical', () => {
  const document = new CaseDocument(network, { ...ieee39,
    buses: [{ ...ieee39.buses[0]!, mon: ['vr'] }],
    devices: [{ ...ieee39.devices.find(row => row.class === 'Genrou')!, mon: [] }],
  }, testModels);
  const { channels } = compile(document, []);
  expect(channels.map(channel => channel.output)).toEqual(['Va', 'Vm', 'Vr']);
  const wanted = compile(document, [{ collection: 'devices', output: 'omega' }]);
  expect(wanted.channels.at(-1)).toMatchObject({ output: 'omega', description: 'Rotor speed' });
});

it('reads the fields, native connections and recording of a newly declared device', () => {
  const models = new Models(modelsSchema.parse([{
    class: 'SensorForTest', description: 'Signal sensor',
    parameters: [{ name: 'gain', units: 'V/A', symbol: 'G', description: 'Input gain' }],
    buses: [{ name: 'terminal', description: 'Measured bus' }], inputs: [{ name: 'drive', description: 'Drive signal' }],
    outputs: [{ name: 'result', description: 'Result signal' }],
    initial_values: [{ name: 'offset', units: 'V', description: 'Starting offset' }],
    monitors: [{ name: 'reading', units: 'V', description: 'Observed reading' }],
  }]));
  const document = new CaseDocument(network, { ...createCase(),
    buses: [{ class: 'Bus', name: 'A', number: 1, params: {} }],
    signals: [{ signal_id: 2, name: 'Drive' }, { signal_id: 3, name: 'Result' }],
    devices: [{ class: 'SensorForTest', id: 'probe', params: { gain: 2 }, ports: { terminal: 1, drive: 2, result: 3 } }],
  }, models);
  const target = { collection: 'devices', class: 'SensorForTest' } as const;
  const record = document.rows('devices')[0]!, signal = document.find('signals', 3)!;
  expect(record.value.ports).toEqual({ terminal: document.find('buses', 1), drive: document.find('signals', 2), result: signal });
  expect(document.ports(target).drive?.direction).toBe('in');
  expect(document.ports(target).result?.direction).toBe('out');
  expect(document.signalOutputCount(signal)).toBe(1);
  expect(document.fields(target).find(field => field.id === 'params.gain')).toMatchObject({ label: 'Input gain', kind: 'number', unit: 'V/A' });
  const state = parseState('{"header":{},"devices":{"probe":{"offset":0.25}}}');
  expect(stateFields(document, state, target)).toMatchObject([{ id: 'state.offset', label: 'Starting offset', kind: 'number', unit: 'V' }]);
  const recording = compile(document, [{ ...target, output: 'reading' }]);
  expect(recording.channels.at(-1)).toMatchObject({ column: 'SensorForTest_probe_reading', element: record.ref, unit: 'V', description: 'Observed reading' });
});
