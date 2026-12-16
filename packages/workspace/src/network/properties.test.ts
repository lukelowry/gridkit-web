import { expect, it } from 'vitest';
import type { FieldInfo } from '@gridkit/library';
import type { MarkDefinition } from './marks.js';
import { defaultEncoding, describeScale } from './scales.js';
import { encodingOf } from './encoding.js';
import { markName, optionAt, propertiesOf, propertyLabel, readsAt, signalsFor } from './properties.js';

const buses = { id: 'buses', target: { collection: 'buses' }, kind: 'vertices', options: { color: { colormap: 'rdbu', value: '$mon.Vm~change' }, label: { text: '$name' } } } as MarkDefinition;
const branches = { id: 'branches', target: { collection: 'devices', class: 'Branch' }, kind: 'edges', options: {} } as MarkDefinition;
const column = (id: string, kind: FieldInfo['kind'], present = 1, categories?: string[]): FieldInfo => ({ id, label: id, kind, ...categories && { categories }, presence: { present, total: 1 } } as FieldInfo);
const property = (mark: MarkDefinition, path: string) => propertiesOf(mark).find(property => property.path === path)!;

it('lists the properties a column can map to, the common before the advanced', () => {
  expect(propertiesOf(buses).filter(property => !property.advanced).map(property => property.path))
    .toEqual(['color', 'radius', 'bearing', 'elevation', 'label.text', 'visible']);
  expect(propertiesOf(branches).filter(property => !property.advanced).map(property => property.path))
    .toEqual(['color', 'width', 'flow', 'label.text', 'visible']);
  expect(propertiesOf(buses).filter(property => property.advanced).map(property => property.path))
    .toEqual(['label.offset.0', 'label.offset.1']);
  expect([markName(buses), markName(branches)]).toEqual(['Bus', 'Branch']);
});

it('offers each property the signals it takes that any element has', () => {
  const fields = [column('uuid', 'text'), column('name', 'text'), column('params.type', 'text', 1, ['PQ', 'PV']), column('number', 'number'),
    column('placement.network.x', 'number'), column('params.kv', 'number'), column('state.Vm', 'number', 0), column('params.open', 'bool'),
    column('params.from', 'reference'), column('mon.Vm', 'number'), column('mon.p1', 'number')];
  const offered = (mark: MarkDefinition, path: string) => signalsFor(property(mark, path), fields).map(field => field.id);
  // A color takes a text only with categories; a size, a number alone; comets, a branch's power.
  expect(offered(buses, 'color')).toEqual(['params.type', 'number', 'params.kv', 'mon.Vm', 'mon.p1']);
  expect(offered(buses, 'radius')).toEqual(['number', 'params.kv', 'mon.Vm', 'mon.p1']);
  expect(offered(buses, 'label.text')).toEqual(['name', 'params.type', 'number', 'params.kv', 'mon.Vm', 'mon.p1']);
  expect(offered(branches, 'flow')).toEqual(['mon.p1']);
  expect(offered(buses, 'visible')).toEqual(['params.open']);
  expect(propertyLabel(buses, property(buses, 'radius'))).toBe('Bus radius');
  expect(propertyLabel(branches, property(branches, 'flow'))).toBe('Branch comet speed');
});

it('scales a column read through a scale or a colormap, or an output a run records read as it is', () => {
  const scaled = (item: ReturnType<typeof property>, value: unknown) => describeScale(item, encodingOf(value, item.control), [])?.encoding ?? null;
  expect(scaled(property(buses, 'color'), optionAt(buses, 'color'))).toMatchObject({ kind: 'colormap', field: 'mon.Vm~change', domain: 'shown' });
  expect(scaled(property(branches, 'flow'), { scale: [60, -60], value: '$mon.p1', domain: [-2, 2] })).toMatchObject({ kind: 'scale', domain: [-2, 2] });
  expect(scaled(property(buses, 'label.text'), '$mon.Vm')).toEqual({ kind: 'field', field: 'mon.Vm' });
  expect(scaled(property(buses, 'label.text'), '$name')).toBeNull();
  expect(scaled(property(buses, 'visible'), '$params.open')).toBeNull();
  expect(scaled(property(buses, 'radius'), { add: ['$params.kv', '$params.x'] })).toBeNull();
});

it('reads what a property maps, each column by its measure', () => {
  expect(readsAt('color', optionAt(buses, 'color'))).toEqual([{ output: 'mon.Vm', basis: 'change' }]);
  expect(readsAt('label.text', optionAt(buses, 'label.text'))).toEqual([{ output: 'name', basis: 'value' }]);
  expect(readsAt('radius', optionAt(buses, 'radius'))).toEqual([]);
});

it('reads a deployment label written directly as a field or expression', () => {
  for (const label of ['$name', { field: 'name' }]) {
    const mark = { ...buses, options: { ...buses.options, label } };
    expect(optionAt(mark, 'label.text')).toEqual(label);
    expect(readsAt('label.text', optionAt(mark, 'label.text'))).toEqual([{ output: 'name', basis: 'value' }]);
    expect(propertiesOf(mark).map(property => property.path)).toContain('label.offset.0');
  }
});

it('uses voltage bounds for marker colors as well as bus colors', () => {
  const marker = property({ ...branches, kind: 'edges', options: { markers: ['rectangle'] } }, 'markers.0.color');
  const signal = column('params.kv', 'number');
  const encoding = defaultEncoding(marker, signal, 'signed');
  expect(encoding).toMatchObject({ kind: 'colormap', domain: [60, 800] });
  expect(describeScale(marker, encoding, [signal])?.defaultDomain).toEqual([60, 800]);
});
