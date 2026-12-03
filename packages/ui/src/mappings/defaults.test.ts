import { expect, it } from 'vitest';
import type { FieldInfo } from '@gridkit/library';
import type { MarkDefinition } from '../domain/views.js';
import { isVoltage, reading, voltagePalette } from './defaults.js';
import { propertiesOf } from './mappings.js';

const buses = { id: 'buses', target: { collection: 'buses' }, kind: 'vertices', options: {} } as MarkDefinition;
const branches = { id: 'branches', target: { collection: 'devices', class: 'Branch' }, kind: 'edges', options: {} } as MarkDefinition;
const read = (mark: MarkDefinition, path: string, id: string, kind: FieldInfo['kind'] = 'number', choices?: string[]) =>
  reading(propertiesOf(mark).find(property => property.path === path)!, { id, kind, ...choices && { choices } });

it('reads an output over its own domain and a deviation across its band, whether a state holds it or a run records it', () => {
  expect(read(buses, 'color', 'sim.Vm')).toEqual({ colormap: 'rdbu', value: '$sim.Vm', domain: [0.8, 1.2] });
  expect(read(buses, 'color', 'state.Vm')).toEqual({ colormap: 'rdbu', value: '$state.Vm', domain: [0.8, 1.2] });
  expect(read(buses, 'color', 'sim.Va')).toEqual({ colormap: 'twilight', value: '$sim.Va', domain: [-Math.PI, Math.PI] });
  expect(read(buses, 'color', 'sim.Vm~percent')).toEqual({ colormap: 'rdbu', value: '$sim.Vm~percent', domain: [-10, 10] });
  expect(read(buses, 'elevation', 'sim.Vm')).toEqual({ scale: [0, 1], value: '$sim.Vm', domain: [0, 1.3] });
  expect(read(buses, 'elevation', 'sim.Vm~change')).toEqual({ scale: [0, 1], value: '$sim.Vm~change', domain: [-0.1, 0.1] });
  expect(read(buses, 'radius', 'state.Vm')).toEqual({ scale: [3, 12], value: '$state.Vm', domain: [0.8, 1.2] });
});

it('reads anything else over the values shown, a voltage level through its palette, and a text a color for each choice', () => {
  expect(read(buses, 'color', 'number')).toEqual({ colormap: 'viridis', value: '$number' });
  expect(read(buses, 'elevation', 'params.kv')).toEqual({ scale: [0, 1], value: '$params.kv' });
  expect(read(buses, 'color', 'params.kv')).toEqual({ colormap: voltagePalette(false), value: '$params.kv', domain: [60, 800] });
  expect(read(buses, 'color', 'params.type', 'text', ['PQ', 'PV'])).toMatchObject({ colormap: { kind: 'categorical', values: ['PQ', 'PV'] }, value: '$params.type' });
  expect(read(buses, 'label.text', 'name', 'text')).toBe('$name');
  expect(read(buses, 'visible', 'params.open', 'bool')).toBe('$params.open');
  expect(isVoltage(voltagePalette(true))).toBe(true);
  expect(isVoltage('viridis')).toBe(false);
});

it('moves comets as fast as a branch\'s power reaches, either way', () => {
  expect(read(branches, 'flow', 'sim.p1')).toEqual({ scale: [-60, 60], value: '$sim.p1', domain: [-2, 2] });
  expect(read(branches, 'flow', 'state.q2')).toEqual({ scale: [-60, 60], value: '$state.q2', domain: [-2, 2] });
  expect(read(branches, 'flow', 'sim.p1~change')).toEqual({ scale: [-60, 60], value: '$sim.p1~change', domain: [-1, 1] });
});
