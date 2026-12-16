import { expect, it } from 'vitest';
import type { FieldInfo } from 'solver';
import type { MarkDefinition } from '../../src/network/marks.js';
import type { Preferences } from '../../src/preferences/definitions.js';
import { isVoltage, defaultEncoding, voltagePalette } from '../../src/network/scales.js';
import { nodeOf } from '../../src/network/encoding.js';
import { propertiesOf } from '../../src/network/properties.js';

const buses = { id: 'buses', target: { collection: 'buses' }, kind: 'vertices', options: {} } as MarkDefinition;
const branches = { id: 'branches', target: { collection: 'devices', class: 'Branch' }, kind: 'edges', options: {} } as MarkDefinition;
const read = (mark: MarkDefinition, path: string, id: string, kind: FieldInfo['kind'] = 'number', categories?: string[],
  changeColor: Preferences['changeColor'] = 'signed') => {
  const property = propertiesOf(mark).find(property => property.path === path)!;
  return nodeOf(defaultEncoding(property, { id, kind, ...categories && { categories } }, changeColor));
};

it('fits every numerical mapping to the whole simulation, including derived signals', () => {
  for (const mark of [buses, branches]) for (const { path, control } of propertiesOf(mark)) {
    if (control === 'label' || control === 'direct') continue;
    for (const field of ['mon.Vm', 'mon.Va', 'mon.p1', 'mon.Vm~change', 'mon.Vm~percent', 'derived.frequencyDeviation', 'derived.busFrequency'])
      expect(read(mark, path, field)).toMatchObject({ domain: 'all' });
  }
});

it('takes its palette from the quantity and its extents from the recording', () => {
  const diverging = { kind: 'diverging' };
  expect(read(buses, 'color', 'mon.Vm')).toEqual({ colormap: diverging, value: '$mon.Vm', domain: 'all' });
  expect(read(buses, 'color', 'mon.Va')).toEqual({ colormap: 'twilight', value: '$mon.Va', domain: 'all' });
  expect(read(buses, 'color', 'mon.Vm~percent')).toEqual({ colormap: diverging, value: '$mon.Vm~percent', domain: 'all', center: 0 });
  expect(read(buses, 'color', 'derived.frequencyDeviation')).toEqual({ colormap: diverging, value: '$derived.frequencyDeviation', domain: 'all', center: 0 });
});

it('doubles the elevation range and preserves the sign of deviations', () => {
  expect(read(buses, 'elevation', 'mon.Vm')).toEqual({ scale: [0, 2], value: '$mon.Vm', domain: 'all' });
  expect(read(buses, 'elevation', 'mon.Vm~change')).toEqual({ scale: [0, 2], value: '$mon.Vm~change', domain: 'all', center: 0 });
  expect(read(buses, 'radius', 'mon.Vm~percent')).toEqual({ scale: [3, 12], value: { abs: ['$mon.Vm~percent'] }, domain: 'all' });
  expect(read(branches, 'color', 'mon.p1~change', 'number', undefined, 'magnitude'))
    .toEqual({ colormap: { kind: 'sequential' }, value: { abs: ['$mon.p1~change'] }, domain: 'all' });
});

it('fits case and state fields without assuming input limits', () => {
  expect(read(buses, 'color', 'state.Vm')).toEqual({ colormap: { kind: 'diverging' }, value: '$state.Vm' });
  expect(read(buses, 'radius', 'state.Vm')).toEqual({ scale: [3, 12], value: '$state.Vm' });
  expect(read(buses, 'elevation', 'params.kv')).toEqual({ scale: [0, 2], value: '$params.kv' });
  expect(read(buses, 'color', 'params.kv')).toEqual({ colormap: voltagePalette(false), value: '$params.kv' });
  expect(read(buses, 'color', 'params.type', 'text', ['PQ', 'PV'])).toMatchObject({ colormap: { kind: 'categorical', values: ['PQ', 'PV'] }, value: '$params.type' });
  expect(read(buses, 'label.text', 'name', 'text')).toBe('$name');
  expect(read(buses, 'visible', 'params.open', 'bool')).toBe('$params.open');
  expect(isVoltage(voltagePalette(true))).toBe(true);
  expect(isVoltage('viridis')).toBe(false);
});

it('keeps comets stationary at zero and respects the direction of branch power', () => {
  expect(read(branches, 'flow', 'mon.p1')).toEqual({ scale: [60, -60], value: '$mon.p1', domain: 'all', center: 0 });
  expect(read(branches, 'flow', 'state.q2')).toEqual({ scale: [-60, 60], value: '$state.q2', center: 0 });
  expect(read(branches, 'flow', 'mon.p1~change')).toEqual({ scale: [60, -60], value: '$mon.p1~change', domain: 'all', center: 0 });
});
