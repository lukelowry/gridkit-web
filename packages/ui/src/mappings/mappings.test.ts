import { expect, it } from 'vitest';
import type { FieldInfo } from '@gridkit/library';
import type { MarkDefinition } from '../domain/views.js';
import { destinationsFor, markName, optionAt, propertiesOf, readsAt } from './mappings.js';

const buses = { id: 'buses', target: { collection: 'buses' }, kind: 'vertices', options: { color: { colormap: 'rdbu', value: '$sim.Vm~change' }, label: { text: '$name' } } } as MarkDefinition;
const branches = { id: 'branches', target: { collection: 'devices', class: 'Branch' }, kind: 'edges', options: {} } as MarkDefinition;
const column = (kind: FieldInfo['kind']): FieldInfo => ({ id: 'params.x', label: 'x', kind, presence: { present: 1, total: 1 } } as FieldInfo);

it('lists the properties a column can map to, the common before the advanced', () => {
  expect(propertiesOf(buses).filter(property => !property.advanced).map(property => property.path))
    .toEqual(['color', 'radius', 'bearing', 'elevation', 'label.text', 'visible']);
  expect(propertiesOf(branches).filter(property => !property.advanced).map(property => property.path))
    .toEqual(['color', 'width', 'flow', 'label.text', 'visible']);
  expect(propertiesOf(buses).filter(property => property.advanced).map(property => property.path))
    .toEqual(['label.place', 'label.offset.0', 'label.offset.1']);
  expect([markName(buses), markName(branches)]).toEqual(['Bus', 'Branch']);
});

it('offers each column the properties its kind can set, named by mark', () => {
  const offered = (kind: FieldInfo['kind'], marks = [buses]) => destinationsFor({ target: { collection: 'buses' }, field: column(kind) }, marks).map(d => d.label);
  expect(offered('bool')).toEqual(['Bus visibility']);
  expect(offered('text')).toContain('Bus label position');
  expect(offered('number')).not.toContain('Bus label position');
  expect(offered('reference')).toEqual([]);
  expect(offered('number', [branches])).toEqual([]);
});

it('reads what a property maps, each column by its measure', () => {
  expect(readsAt('color', optionAt(buses, 'color'))).toEqual([{ output: 'sim.Vm', basis: 'change' }]);
  expect(readsAt('label.text', optionAt(buses, 'label.text'))).toEqual([{ output: 'name', basis: 'value' }]);
  expect(readsAt('radius', optionAt(buses, 'radius'))).toEqual([]);
});
