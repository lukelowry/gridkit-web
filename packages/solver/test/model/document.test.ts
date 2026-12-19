import { testDocument } from '../inputs.js';
import { indexedDocument, indexFile, caseReader } from 'solver';
import { network } from '../../src/model/network.js';
import { expect, it } from 'vitest';
import fixture from '../small.case.json';
import { createCase } from '../../src/model/case.js';
import { compiledFile, parseCase } from '../compile.js';
import { testModels } from '../models.js';

const input = () => parseCase(JSON.stringify(fixture));

it('shares the indexed metadata and decodes a row just once', () => {
  const value = input(), document = testDocument(network, value);
  const bus = document.find('buses', 1)!;
  expect(document.info.header).toEqual(value.header);
  expect(document.info).toBe(document.layout.info);
  expect(document.info.params).toEqual(value.params);
  expect(document.get(bus)!.value.params).toEqual(value.buses[0]!.params);
  expect(document.get(bus)).toBe(document.rows('buses')[0]);
  expect(document).not.toHaveProperty('edit');
  expect(document).not.toHaveProperty('apply');
});

it('reads supplied identities, network coordinates, and native geographic placement', () => {
  const value = input(), placement = { network: [20, 40], unknown: [1, 2] };
  const north = { ...value.buses[0]!, $ui: { stamp: 1, id: 'north', placement } };
  const document = testDocument(network, { ...value, buses: [value.buses[1]!, north] });
  expect(document.find('buses', 1)).toEqual({ collection: 'buses', id: 'north' });
  expect(document.get('north')!.placement).toEqual({ network: [20, 40], geographic: [-90.1, 35.1] });
  expect(document.rows('devices')[1]!.value.extension).toEqual(fixture.devices[1]!.extension);
  const opaque = testDocument(network, { ...value, buses: [{ ...north, extension: ['opaque'] }] });
  expect(opaque.get('north')!.value.extension).toEqual(['opaque']);
});

it('indexes native identifiers, storage order and incoming connections without altering them', () => {
  const document = testDocument(network, input());
  const north = document.find('buses', 1)!, south = document.find('buses', 2)!, branch = document.find('devices', 'line-1')!;
  expect(document.size).toBe(5);
  expect(document.rows('buses').map(row => row.value.number)).toEqual([1, 2]);
  expect(document.get(branch)!.value.ports).toEqual({ bus1: north, bus2: south });
  expect(document.dependents(north)).toEqual([branch]);
  expect(document.dependents({ collection: 'buses', id: 'missing' })).toEqual([]);
  expect(document.get({ collection: 'devices', id: north.id })).toBeUndefined();
  expect(document.number(north)).toBe(1);
  expect(document.number(-12)).toBe(-12);
  expect(() => document.number(branch)).toThrow('bus or signal');
  expect(() => document.number({ collection: 'buses', id: 'missing' })).toThrow('missing');
  expect(document.identifierTaken('buses', 1, north)).toBe(false);
  expect(document.identifierTaken('buses', 1)).toBe(true);
});

it('materializes only the requested class in the indexed view', async () => {
  const index = await indexFile(compiledFile('example.case.msgpack', input()));
  const read: number[] = [];
  const document = indexedDocument({ ...caseReader, readRow(bytes, offsets, i) {
    read.push(i);
    return caseReader.readRow(bytes, offsets, i);
  } }, index, testModels);
  const rows = (kind: string) => Array.from(document.indices({ collection: 'devices', class: kind }, 0, document.size),
    index => document.rowAt('devices', index));
  expect(rows('Branch')[0]).toBe(rows('Branch')[0]);
  expect(read).toEqual([0]);
  expect(rows('Missing')).toEqual([]);
});

it('does not connect ambiguous imports or invent meanings for unknown device ports', () => {
  const value = input();
  const document = testDocument(network, { ...value, buses: [value.buses[0]!, ...value.buses] });
  expect(document.find('buses', 1)).toBeUndefined();
  expect(document.rows('devices')[0]!.value.ports.bus1).toBe(1);
  expect(document.rows('devices')[1]!.value.ports.input).toBe(0);
  expect(document.identifierTaken('buses', 1, document.rows('buses')[0]!.ref)).toBe(true);
});

it('keeps supplied identities even when they coincide with generated IDs across collections', () => {
  const value = input();
  const source = { ...value, devices: [{ ...value.devices[0]!, $ui: { id: 'b0' } },
    { ...value.devices[1]!, $ui: { id: 'b1' } }] };
  const first = testDocument(network, source);
  expect(first.get('b0')?.ref.collection).toBe('devices');
  expect(first.layout.keys.buses.ids).toEqual(['b2', 'b3']);
  expect(testDocument(network, source).layout.keys.buses.ids).toEqual(first.layout.keys.buses.ids);
});

it('reads past metadata it does not know, and rejects duplicate stable IDs', () => {
  const saved = input(), bus = { ...saved.buses[0]!, $ui: { id: 'north' } };
  expect(() => testDocument(network, { ...saved, buses: [bus, bus] })).toThrow('duplicate identity');
  const later = testDocument(network, { ...saved, buses: [{ ...saved.buses[0]!, $ui: { version: 2, id: 'future', layers: [] } }] });
  expect(later.rows('buses')[0]!.ref.id).toBe('future');
});

it('preserves explicit signal references on custom devices and arbitrary native class/port names', () => {
  const value = input();
  const document = testDocument(network, { ...value,
    signals: [{ signal_id: 10, name: 'Control', $ui: { id: 'control' } }],
    devices: [
      { class: 'Controller', id: 'controller', ports: { input: 10 }, params: {}, $ui: { id: 'controller-id', ports: { input: { collection: 'signals', id: 'control' } } } },
      { class: 'constructor', id: 'custom', ports: { toString: 42 }, params: {} },
    ],
  });
  expect(document.get(document.find('devices', 'controller')!)!.value.ports.input).toEqual({ collection: 'signals', id: 'control' });
  expect(document.get(document.find('devices', 'custom')!)!.value.ports.toString).toBe(42);
});

it('rejects stale saved port references after external renumbering', () => {
  const saved = input();
  const changed = testDocument(network, { ...saved,
    buses: [{ ...saved.buses[0]!, number: 77, $ui: { id: 'north' } }, saved.buses[1]!],
    devices: [{ ...saved.devices[0]!, $ui: { id: 'line', ports: { bus1: { collection: 'buses', id: 'north' } } } }],
  });
  expect(changed.rows('devices')[0]!.value.ports.bus1).toBe(1);
  expect(changed.dependents(changed.find('buses', 77)!)).toEqual([]);
});

it('indexes mixed field types and presence once and keeps metadata immutable', () => {
  const value = input(), document = testDocument(network, { ...value, buses: [
    { ...value.buses[0]!, params: { kv: 230, extra: 1, flag: true } },
    { ...value.buses[1]!, params: { kv: 115, extra: 'text' } },
  ] });
  const target = { collection: 'buses', class: 'Bus' } as const, fields = document.fields(target);
  expect(fields.find(field => field.id === 'params.extra')).toMatchObject({ kind: null, presence: { present: 2, total: 2 } });
  expect(fields.find(field => field.id === 'params.flag')).toMatchObject({ kind: 'bool', presence: { present: 1, total: 2 } });
  expect(document.fields(target)).toBe(fields);
  expect(document.targets).toBe(document.targets);
  expect(Object.isFrozen(fields)).toBe(true);
  expect(Object.isFrozen(document.targets)).toBe(true);
  expect(Object.isFrozen(document.fields({ collection: 'buses' }))).toBe(true);
  expect(testDocument(network, createCase()).fields({ collection: 'buses' }).find(field => field.id === 'params.kv')?.presence).toEqual({ present: 0, total: 0 });
});

it('reads a bus’s split native signal ports and counts its outgoing references', () => {
  const value = input(), document = testDocument(network, { ...value, buses: [
    { ...value.buses[0]!, class: 'SignalVoltageIn', ports_in: { vr: 0, vi: 1 }, ports_out: { ir: 2, ii: 3 } },
    { ...value.buses[1]!, class: 'SignalVoltageOut' },
  ], signals: [0, 1, 2, 3].map(signal_id => ({ signal_id, name: String(signal_id) })) }, testModels);
  const row = document.rows('buses')[0]!;
  expect(row.value.ports.vr).toEqual(document.find('signals', 0));
  expect(row.value.ports.ir).toEqual(document.find('signals', 2));
  expect(document.signalOutputCount(document.find('signals', 2)!)).toBe(1);
  expect(document.ports({ collection: 'buses' }).vr).toMatchObject({ target: 'signals', direction: 'both' });
});

it('indexes observed string parameter categories across classes', () => {
  const value = input(), document = testDocument(network, { ...value, devices: [
    { ...value.devices[0]!, params: { mode: 'A' } },
    { ...value.devices[0]!, params: { mode: 'A' } },
    { ...value.devices[1]!, params: { mode: 'B' } },
  ] }, testModels);
  const fields = document.fields({ collection: 'devices' });
  expect(fields.find(field => field.id === 'params.mode')).toMatchObject({ kind: 'text', categories: ['A', 'B'] });
  expect(fields.find(field => field.id === 'id')?.categories).toBeUndefined();
});

it('inspects indexed file slices with the same identities, connections and exact parameters as the worker', async () => {
  const text = JSON.stringify(fixture).replace('North', 'North \u26a1').replace(/"kv":230/, '"kv":230.00');
  const index = await indexFile(compiledFile('example.case.msgpack', JSON.parse(text)));
  const document = indexedDocument(caseReader, index);
  const page = indexedDocument(caseReader, structuredClone(index));
  const branch = document.rows('devices')[0]!, bus = document.find('buses', 1)!;
  expect(page.get(branch.ref)).toEqual(branch);
  expect(page.get(bus.id)).toEqual(document.get(bus));
  expect(page.dependents(bus)).toEqual(document.dependents(bus));
  expect(Object.isFrozen(page.info.header)).toBe(true);
});
