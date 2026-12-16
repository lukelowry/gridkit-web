import { expect, it } from 'vitest';
import type { FieldInfo } from '@gridkit/library';
import type { MarkDefinition } from './marks.js';
import type { Preferences } from '../preferences/definitions.js';
import { isVoltage, defaultEncoding, voltagePalette } from './scales.js';
import { nodeOf } from './encoding.js';
import { propertiesOf } from './properties.js';

const buses = { id: 'buses', target: { collection: 'buses' }, kind: 'vertices', options: {} } as MarkDefinition;
const branches = { id: 'branches', target: { collection: 'devices', class: 'Branch' }, kind: 'edges', options: {} } as MarkDefinition;
const read = (mark: MarkDefinition, path: string, id: string, kind: FieldInfo['kind'] = 'number', categories?: string[],
  changeColor: Preferences['changeColor'] = 'signed') => {
  const property = propertiesOf(mark).find(property => property.path === path)!;
  return nodeOf(defaultEncoding(property, { id, kind, ...categories && { categories } }, changeColor));
};

it('reads an output over its own domain and a deviation across its band, whether a state holds it or a run records it', () => {
  const diverging = { kind: 'diverging' };
  expect(read(buses, 'color', 'mon.Vm')).toEqual({ colormap: diverging, value: '$mon.Vm', domain: [0.8, 1.2] });
  expect(read(buses, 'color', 'state.Vm')).toEqual({ colormap: diverging, value: '$state.Vm', domain: [0.8, 1.2] });
  expect(read(buses, 'color', 'mon.Va')).toEqual({ colormap: 'twilight', value: '$mon.Va', domain: [-Math.PI, Math.PI] });
  expect(read(buses, 'color', 'mon.Vm~percent')).toEqual({ colormap: diverging, value: '$mon.Vm~percent', domain: [-10, 10] });
  expect(read(buses, 'elevation', 'mon.Vm')).toEqual({ scale: [0, 1], value: '$mon.Vm', domain: [0, 1.3] });
  expect(read(buses, 'elevation', 'mon.Vm~change')).toEqual({ scale: [0, 1], value: '$mon.Vm~change', domain: [-0.1, 0.1] });
  expect(read(buses, 'radius', 'state.Vm')).toEqual({ scale: [3, 12], value: '$state.Vm', domain: [0.8, 1.2] });
});

it('sizes a deviation by how far it goes either way, a height by its sign', () => {
  expect(read(branches, 'width', 'mon.p1~change')).toEqual({ scale: [1, 6], value: { abs: ['$mon.p1~change'] }, domain: [0, 1] });
  expect(read(buses, 'radius', 'mon.Vm~percent')).toEqual({ scale: [3, 12], value: { abs: ['$mon.Vm~percent'] }, domain: [0, 10] });
  expect(read(buses, 'elevation', 'mon.Vm~change')).toMatchObject({ value: '$mon.Vm~change', domain: [-0.1, 0.1] });
});

it('reads anything else over the values shown, a voltage level through its palette, and a text a color for each choice', () => {
  expect(read(buses, 'color', 'number')).toEqual({ colormap: { kind: 'sequential' }, value: '$number' });
  expect(read(buses, 'elevation', 'params.kv')).toEqual({ scale: [0, 1], value: '$params.kv' });
  expect(read(buses, 'color', 'params.kv')).toEqual({ colormap: voltagePalette(false), value: '$params.kv', domain: [60, 800] });
  expect(read(buses, 'color', 'params.type', 'text', ['PQ', 'PV'])).toMatchObject({ colormap: { kind: 'categorical', values: ['PQ', 'PV'] }, value: '$params.type' });
  expect(read(buses, 'label.text', 'name', 'text')).toBe('$name');
  expect(read(buses, 'visible', 'params.open', 'bool')).toBe('$params.open');
  expect(isVoltage(voltagePalette(true))).toBe(true);
  expect(isVoltage('viridis')).toBe(false);
});

it('moves comets along the power a branch carries, as fast as it reaches, from either end\'s reading', () => {
  // Power into the from bus is positive while it flows from the to bus: comets run back toward the from bus.
  expect(read(branches, 'flow', 'mon.p1')).toEqual({ scale: [60, -60], value: '$mon.p1', domain: [-2, 2] });
  expect(read(branches, 'flow', 'state.q2')).toEqual({ scale: [-60, 60], value: '$state.q2', domain: [-2, 2] });
  expect(read(branches, 'flow', 'mon.p1~change')).toEqual({ scale: [60, -60], value: '$mon.p1~change', domain: [-1, 1] });
});

it('reads an output that rests at zero as a deviation: across its band, through the diverging palette', () => {
  expect(read(buses, 'color', 'derived.frequencyDeviation')).toEqual({ colormap: { kind: 'diverging' }, value: '$derived.frequencyDeviation', domain: [-0.2, 0.2] });
  expect(read(buses, 'radius', 'derived.frequencyDeviation')).toEqual({ scale: [3, 12], value: { abs: ['$derived.frequencyDeviation'] }, domain: [0, 0.2] });
  expect(read(buses, 'color', 'derived.busFrequency')).toEqual({ colormap: { kind: 'sequential' }, value: '$derived.busFrequency', domain: 'all' });
});

it('colors a change either way from none, or by how far it went where changes color by magnitude', () => {
  expect(read(branches, 'color', 'mon.p1~change', 'number', undefined, 'magnitude'))
    .toEqual({ colormap: { kind: 'sequential' }, value: { abs: ['$mon.p1~change'] }, domain: [0, 1] });
  // A value reads either side of its middle, however changes color.
  expect(read(buses, 'color', 'mon.Vm', 'number', undefined, 'magnitude')).toEqual({ colormap: { kind: 'diverging' }, value: '$mon.Vm', domain: [0.8, 1.2] });
  // Asked for, any column reads how far it goes.
  expect(nodeOf(defaultEncoding(propertiesOf(buses).find(property => property.path === 'color')!, { id: 'params.kv', kind: 'number' }, 'signed', true)))
    .toEqual({ colormap: { kind: 'sequential' }, value: { abs: ['$params.kv'] } });
});
