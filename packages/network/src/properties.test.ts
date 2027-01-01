import type { FieldInfo } from 'formats';
import { expect, it } from 'vitest';
import type { Mark } from './marks.js';
import { propertiesOf } from './properties.js';

const paths = (...of: Parameters<typeof propertiesOf>) => propertiesOf(...of).map(({ path }) => path);
const signal = (id: string, kind: FieldInfo['kind'], categories?: string[]): FieldInfo =>
  ({ id, label: id, kind, ...categories && { categories }, presence: { present: 1, total: 1 } });

it('lists the properties of each mark in menu order, with those its style and its label add', () => {
  expect(paths('buses', {}, false)).toEqual(['color', 'radius', 'bearing', 'elevation', 'label.text', 'visible']);
  expect(paths('buses', { buses: { glow: { radius: 8 }, marker: { symbol: { paths: ['M0 0'] } } } }, true)).toEqual(
    ['color', 'radius', 'bearing', 'elevation', 'label.text', 'visible', 'glow.opacity', 'marker.symbol.index', 'label.offset.0', 'label.offset.1']);
  expect(paths('branches', {}, false)).toEqual(['color', 'width', 'dash', 'flow', 'label.text', 'visible', 'blend']);
  expect(paths('branches', { branches: { blend: [0, 1], markers: [{ marker: 'diamond' }], glow: { radius: 8 } } }, false)).toEqual(['color', 'width', 'dash', 'flow',
    'label.text', 'visible', 'blend.0', 'blend.1', 'markers.0.at', 'markers.0.size', 'markers.0.offset', 'markers.0.color', 'markers.0.visible', 'glow.opacity']);
});

it('offers each property the signals it can draw', () => {
  const signals = [signal('name', 'text'), signal('params.type', 'text', ['PQ', 'PV']), signal('number', 'number'), signal('params.open', 'bool'),
    signal('mon.Vm', 'number'), signal('mon.Vm~change', 'number'), signal('mon.p1', 'number')];
  const offered = (mark: Mark, path: string) => {
    const property = propertiesOf(mark, {}, false).find(property => property.path === path)!;
    return signals.filter(signal => property.takes(signal)).map(({ id }) => id);
  };
  // A color takes a text only of few values, a size a number alone, and comets a power into a branch or a deviation.
  expect(offered('buses', 'color')).toEqual(['params.type', 'number', 'mon.Vm', 'mon.Vm~change', 'mon.p1']);
  expect(offered('buses', 'radius')).toEqual(['number', 'mon.Vm', 'mon.Vm~change', 'mon.p1']);
  expect(offered('buses', 'label.text')).toEqual(['name', 'params.type', 'number', 'mon.Vm', 'mon.Vm~change', 'mon.p1']);
  expect(offered('branches', 'flow')).toEqual(['mon.Vm~change', 'mon.p1']);
  expect([offered('buses', 'visible'), offered('branches', 'dash')]).toEqual([['params.open'], ['params.open']]);
});
