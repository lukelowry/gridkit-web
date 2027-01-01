import { expect, it } from 'vitest';
import { CaseDocument, indexCase, unpack } from 'formats';
import { packed } from '../test/files.js';
import fixture from '../test/small.case.json';

const [north, south] = fixture.buses as [typeof fixture.buses[0], typeof fixture.buses[0]], [line, other] = fixture.devices;

it('opens a case without unpacking its rows, and reads each by its offset', () => {
  const index = indexCase(packed(fixture)), document = new CaseDocument(index), kept = index.bytes.slice(), { offsets } = index;
  // No byte of these reads as MessagePack, so a document that looks at a row fails.
  index.bytes.fill(0xc1);
  expect(document.fields({ collection: 'buses' }).find(f => f.id === 'params.kv')?.presence.present).toBe(2);
  expect(() => document.get('b1')).toThrow();
  index.bytes.set(kept.subarray(offsets.buses[1], offsets.buses[2]), offsets.buses[1]);
  expect(document.get('b1')?.value.name).toBe('South');
  index.bytes.set(kept);
  expect(index.ends).toEqual(new Map([['Branch', { from: Uint32Array.of(0), to: Uint32Array.of(1) }]]));
  for (const collection of ['buses', 'devices', 'signals'] as const) fixture[collection].forEach((row, i) =>
    expect(unpack(index.bytes.subarray(offsets[collection][i], offsets[collection][i + 1]))).toEqual(row));
});

it('reads the same case from keys in any order, and passes over what it does not know', () => {
  const reversed = (value: unknown): unknown => Array.isArray(value) ? value.map(reversed)
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reversed(item)])) : value;
  const { bytes, offsets, observed, ...index } = indexCase(packed(fixture));
  const later = { subsystems: [{ buses: [{ number: 9 }] }], ...fixture, buses: fixture.buses.map(bus => ({ phases: ['a', 'b'], ...bus })) };
  const { bytes: _, offsets: places, observed: seen, ...same } = indexCase(packed(reversed(later)));
  expect(same).toEqual(index);
  expect(places).not.toEqual(offsets);
  expect(new Set(seen)).toEqual(new Set(observed));
});

it('counts what each class holds, and leaves out points off the earth', () => {
  const { observed, coordinates } = indexCase(packed({ ...fixture, buses: [
    { ...north, params: { kv: 'high' }, extension: { longitude: 181, latitude: 0 } },
    { ...south, name: undefined, params: { kv: 230 }, $ui: { id: 'south', placement: { network: [3, 4] } } }] }));
  expect(observed.find(({ target }) => target.class === 'Bus')?.fields).toEqual({
    uuid: { kind: 'text', present: 2 }, number: { kind: 'number', present: 2 }, class: { kind: 'text', present: 2 }, displayLabel: { kind: 'text', present: 2 },
    name: { kind: 'text', present: 1 }, 'params.kv': { kind: null, present: 2, categories: ['high'] },
    'placement.geographic.longitude': { kind: 'number', present: 1 }, 'placement.geographic.latitude': { kind: 'number', present: 1 },
    'placement.network.x': { kind: 'number', present: 1 }, 'placement.network.y': { kind: 'number', present: 1 },
  });
  expect(Object.values(coordinates).map(column => [...column])).toEqual([[NaN, -90.2], [NaN, 35], [NaN, 3], [NaN, 4], [NaN, 230]]);
});

it('reads the buses that devices join, and the one that others are at, by class', () => {
  const device = (kind: string, ports: object, id = kind) => ({ id, class: kind, ports, params: {} });
  const { ends, terminals } = indexCase(packed({ ...fixture, devices: [device('Vhvdc1', { bus1: 2, bus2: 1 }), line, device('Ccomp4', { bus: 1, bus2: 2 }),
    device('Genrou', { bus: 1 }), device('Vhvdc1', { bus1: 1, bus2: 7 }, 'second')] }));
  expect([...ends.keys()]).toEqual(['Vhvdc1', 'Branch']);
  expect(ends.get('Vhvdc1')).toEqual({ from: Uint32Array.of(1, 0), to: Uint32Array.of(0, 0xffffffff) });
  expect(terminals).toEqual(new Map([['Ccomp4', Uint32Array.of(0)], ['Genrou', Uint32Array.of(0)]]));
});

it('does without signals, and leaves a branch no end where its bus is missing or repeated', () => {
  const { signals, ...rest } = fixture;
  const open = (value: object) => indexCase(packed({ ...rest, ...value }));
  expect(open({}).keys.signals.ids).toEqual([]);
  expect([...open({ buses: [north, north, south] }).ends.get('Branch')!.from]).toEqual([0xffffffff]);
  expect([...open({ devices: [line, { ...line, id: 'short', ports: { bus1: 7 } }] }).ends.get('Branch')!.to]).toEqual([1, 0xffffffff]);
  // A class none of whose devices names a second bus joins nothing.
  expect(open({ devices: [{ ...line, ports: { bus1: 1 } }] }).ends.size).toBe(0);
});

it.each([
  ['an object', []], ['Expected buses', { ...fixture, buses: undefined }], ['Expected devices', { ...fixture, devices: undefined }],
  ['Expected header', { ...fixture, header: undefined }], ['Expected params', { ...fixture, params: 1 }],
  ['a list', { ...fixture, buses: {} }], ['buses[1]: Expected an object', { ...fixture, buses: [north, null] }],
  ['buses[0]: Expected number', { ...fixture, buses: [{ ...north, number: undefined }] }],
  ['buses[1]: Expected number', { ...fixture, buses: [north, { ...south, number: '2' }] }],
  ['devices[1]: Expected text', { ...fixture, devices: [line, { ...other, id: 7 }] }],
  ['devices[0]: Expected class', { ...fixture, devices: [{ ...line, class: undefined }] }],
  ['signals[0]: Expected signal_id', { ...fixture, signals: [{ name: 'control' }] }],
  ['buses[0]: Expected $ui.id', { ...fixture, buses: [{ ...north, $ui: {} }] }],
  ['Duplicate identity: a', { ...fixture, buses: [{ ...north, $ui: { id: 'a' } }], devices: [{ ...line, $ui: { id: 'a' } }] }],
])('refuses a case without what its rows are known by: %s', (message, value) => {
  expect(() => indexCase(packed(value))).toThrow(message);
});
