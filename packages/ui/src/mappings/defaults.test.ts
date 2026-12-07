import { expect, it } from 'vitest';
import type { FieldInfo } from '@gridkit/library';
import type { MarkDefinition } from '../domain/views.js';
import type { Preferences } from '../preferences/definitions.js';
import { isVoltage, magnitudeOf, reading, voltagePalette } from './defaults.js';
import { propertiesOf } from './mappings.js';

const buses = { id: 'buses', target: { collection: 'buses' }, kind: 'vertices', options: {} } as MarkDefinition;
const branches = { id: 'branches', target: { collection: 'devices', class: 'Branch' }, kind: 'edges', options: {} } as MarkDefinition;
const read = (mark: MarkDefinition, path: string, id: string, kind: FieldInfo['kind'] = 'number', categories?: string[],
  changeColor: Preferences['changeColor'] = 'signed') => {
  const property = propertiesOf(mark).find(property => property.path === path)!;
  return reading(property, { id, kind, ...categories && { categories } }, magnitudeOf(property, id, changeColor));
};

it('reads an output over its own domain and a deviation across its band, whether a state holds it or a run records it', () => {
  const diverging = { kind: 'diverging' };
  expect(read(buses, 'color', 'sim.Vm')).toEqual({ colormap: diverging, value: '$sim.Vm', domain: [0.8, 1.2] });
  expect(read(buses, 'color', 'state.Vm')).toEqual({ colormap: diverging, value: '$state.Vm', domain: [0.8, 1.2] });
  expect(read(buses, 'color', 'sim.Va')).toEqual({ colormap: 'twilight', value: '$sim.Va', domain: [-Math.PI, Math.PI] });
  expect(read(buses, 'color', 'sim.Vm~percent')).toEqual({ colormap: diverging, value: '$sim.Vm~percent', domain: [-10, 10] });
  expect(read(buses, 'elevation', 'sim.Vm')).toEqual({ scale: [0, 1], value: '$sim.Vm', domain: [0, 1.3] });
  expect(read(buses, 'elevation', 'sim.Vm~change')).toEqual({ scale: [0, 1], value: '$sim.Vm~change', domain: [-0.1, 0.1] });
  expect(read(buses, 'radius', 'state.Vm')).toEqual({ scale: [3, 12], value: '$state.Vm', domain: [0.8, 1.2] });
});

it('sizes a deviation by how far it goes either way, a height by its sign', () => {
  expect(read(branches, 'width', 'sim.p1~change')).toEqual({ scale: [1, 6], value: { abs: ['$sim.p1~change'] }, domain: [0, 1] });
  expect(read(buses, 'radius', 'sim.Vm~percent')).toEqual({ scale: [3, 12], value: { abs: ['$sim.Vm~percent'] }, domain: [0, 10] });
  expect(read(buses, 'elevation', 'sim.Vm~change')).toMatchObject({ value: '$sim.Vm~change', domain: [-0.1, 0.1] });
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
  expect(read(branches, 'flow', 'sim.p1')).toEqual({ scale: [60, -60], value: '$sim.p1', domain: [-2, 2] });
  expect(read(branches, 'flow', 'state.q2')).toEqual({ scale: [-60, 60], value: '$state.q2', domain: [-2, 2] });
  expect(read(branches, 'flow', 'sim.p1~change')).toEqual({ scale: [60, -60], value: '$sim.p1~change', domain: [-1, 1] });
  expect(read(branches, 'flow', 'sim.p2~rate')).toEqual({ scale: [-60, 60], value: '$sim.p2~rate', domain: [-1, 1] });
});

it('reads an output that rests at zero as a deviation: across its band, through the diverging palette', () => {
  expect(read(branches, 'flow', 'sim.dissipatingEnergy')).toEqual({ scale: [-60, 60], value: '$sim.dissipatingEnergy', domain: [-0.1, 0.1] });
  expect(read(branches, 'color', 'sim.dissipatingEnergy')).toEqual({ colormap: { kind: 'diverging' }, value: '$sim.dissipatingEnergy', domain: [-0.1, 0.1] });
  expect(read(buses, 'radius', 'sim.frequencyDeviation')).toEqual({ scale: [3, 12], value: { abs: ['$sim.frequencyDeviation'] }, domain: [0, 0.2] });
  expect(read(buses, 'color', 'sim.busFrequency')).toEqual({ colormap: { kind: 'sequential' }, value: '$sim.busFrequency', domain: 'all' });
});

it('colors a change either way from none, or by how far it went where changes color by magnitude', () => {
  expect(read(branches, 'color', 'sim.p1~change', 'number', undefined, 'magnitude'))
    .toEqual({ colormap: { kind: 'sequential' }, value: { abs: ['$sim.p1~change'] }, domain: [0, 1] });
  // A value reads either side of its middle, however changes color.
  expect(read(buses, 'color', 'sim.Vm', 'number', undefined, 'magnitude')).toEqual({ colormap: { kind: 'diverging' }, value: '$sim.Vm', domain: [0.8, 1.2] });
  // Asked for, any column reads how far it goes.
  expect(reading(propertiesOf(buses).find(property => property.path === 'color')!, { id: 'params.kv', kind: 'number' }, true))
    .toEqual({ colormap: { kind: 'sequential' }, value: { abs: ['$params.kv'] } });
});
