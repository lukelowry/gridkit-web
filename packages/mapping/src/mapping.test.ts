import type { FieldInfo } from 'formats';
import { field } from 'latkit';
import { describe, expect, it } from 'vitest';
import { curveValue, linearCurve, outputExtent, reframe, rescaleOutputs, validateCurve, type Curve } from './curve.js';
import { defaultMapping, pinned } from './defaults.js';
import { checkMapping, expression, type Mapping, type Property, type Scaled } from './mapping.js';
import { categoryMap, categoryNames, drawn, nextCategory, paletteLabel, palettes, rampCss } from './palettes.js';

const fixed: Curve = { domain: 'fixed', interpolation: 'pchip', anchors: [[0.9, 14], [0.97, 5], [1.03, 5], [1.1, 14]] };
const look = { sequential: 'viridis', diverging: 'rdbu', dark: false } as const;
const draw = (mapping: Mapping) => expression(mapping as Scaled, id => field(id), look);

describe('a curve', () => {
  it('interpolates exact knots and keeps plateaus, clamped ends and reversed segments', () => {
    for (const [x, y] of fixed.anchors) expect(curveValue(fixed, x)).toBeCloseTo(y, 10);
    expect(curveValue(fixed, -2)).toBe(14);
    expect(curveValue(fixed, 2)).toBeCloseTo(14);
    expect(curveValue(fixed, 1)).toBe(5);
    for (let i = 0; i <= 100; i++) {
      const v = curveValue(fixed, 0.9 + i / 500);
      expect(v).toBeGreaterThanOrEqual(5 - 1e-10);
      expect(v).toBeLessThanOrEqual(14 + 1e-10);
    }
    expect(curveValue({ ...fixed, interpolation: 'linear' }, 0.935)).toBeCloseTo(9.5);
    expect(curveValue(fixed, 0.935)).toBeLessThan(9.5);
    expect(curveValue(linearCurve([60, -60], [-1, 1], null), 0)).toBe(0);
  });
  it('keeps point positions proportional across fixed and automatic extents', () => {
    const all = reframe(fixed, 'all', 0);
    expect(all.anchors[1]![0]).toBeCloseTo(0.35);
    expect(curveValue(reframe(all, 'shown', null), 0.5)).toBe(5);
    expect(reframe(all, [30, 130], null).anchors[2]![0]).toBeCloseTo(95);
  });
  it('rejects duplicate, inverted, unbounded and illegal control points', () => {
    for (const x of [1, 0, Infinity, NaN]) expect(() => validateCurve({ ...fixed, anchors: [[1, 3], [x, 4]] })).toThrow();
    expect(() => validateCurve({ ...fixed, domain: 'all', center: null })).toThrow('100%');
    const scale = { kind: 'scale', field: 'params.kv', magnitude: false } as const;
    expect(() => checkMapping({ ...scale, curve: { ...fixed, anchors: [[0, 1], [1, -1], [2, 1]] } }, 'nonnegative')).toThrow('at least 0');
    expect(() => checkMapping({ ...scale, curve: linearCurve([3, 12], [765, 69], null) }, undefined)).toThrow('increase');
    expect(() => checkMapping({ ...scale, kind: 'colormap', palette: 'viridis', curve: fixed }, undefined)).toThrow('between');
    // A height goes below the ground, and a size shrinks as its signal grows.
    checkMapping({ ...scale, curve: linearCurve([-5, 1], 'shown', null) }, undefined);
    checkMapping({ ...scale, curve: linearCurve([12, 3], 'shown', null) }, 'nonnegative');
  });
  it('rescales all outputs without changing the curve shape or input positions', () => {
    const curve = { ...fixed, anchors: [[-1, 6], [0, 2], [1, 10], [3, 6]] } as const;
    expect(outputExtent(curve)).toEqual([2, 10]);
    const next = rescaleOutputs(curve, [-1, 1]);
    expect(next).toEqual({ ...curve, anchors: [[-1, 0], [0, -1], [1, 1], [3, 0]] });
    for (const x of [-1, -.5, 0, .25, 1, 1.5, 3]) expect(curveValue(next, x)).toBeCloseTo((curveValue(curve, x) - 6) / 4);
    expect(rescaleOutputs(linearCurve([10, -10], 'all', 0), [2, 8])).toEqual(linearCurve([8, 2], 'all', 0));
    expect(rescaleOutputs(linearCurve([2, 2], 'shown', null), [1, 3])).toEqual(linearCurve([1, 3], 'shown', null));
    expect(() => rescaleOutputs(curve, [3, 3])).toThrow(/increasing/);
    expect(() => rescaleOutputs(curve, [-1, Infinity])).toThrow(/increasing/);
  });
});

const number = (path: string, range: readonly [number, number], more: Partial<Property> = {}): Property => ({ path, title: path, control: 'number', range, takes: () => true, ...more });
const color: Property = { path: 'color', title: 'color', control: 'color', range: [0, 1], takes: () => true };
const radius = number('radius', [3, 12], { limit: 'nonnegative' }), elevation = number('elevation', [0, 2], { signed: true });
const speed: Property = { ...number('flow', [-60, 60]), control: 'speed' }, label: Property = { ...color, path: 'label.text', control: 'label' };
const by = (property: Property, id: string, more: Partial<FieldInfo> = {}, changeColor: 'signed' | 'magnitude' = 'signed') => defaultMapping(property, { id, kind: 'number', ...more }, changeColor);
const read = (...of: Parameters<typeof by>) => draw(by(...of));

describe('a signal given to a property', () => {
  it('fits what a run records to the whole simulation', () => {
    for (const property of [color, radius, elevation, speed])
      for (const id of ['mon.Vm', 'mon.Va', 'mon.p1', 'mon.Vm~change', 'mon.Vm~percent', 'derived.frequencyDeviation', 'derived.busFrequency'])
        expect(read(property, id)).toMatchObject({ domain: 'all' });
  });
  it('takes its palette from the quantity and its extents from the recording', () => {
    expect(read(color, 'mon.Vm')).toEqual({ colormap: 'rdbu', value: '$mon.Vm', domain: 'all' });
    expect(read(color, 'mon.Va')).toEqual({ colormap: 'twilight', value: '$mon.Va', domain: 'all' });
    expect(read(color, 'mon.Vm~percent')).toEqual({ colormap: 'rdbu', value: '$mon.Vm~percent', domain: 'all', center: 0 });
    expect(read(color, 'derived.frequencyDeviation')).toEqual({ colormap: 'rdbu', value: '$derived.frequencyDeviation', domain: 'all', center: 0 });
    expect(read(color, 'mon.p1~change', {}, 'magnitude')).toEqual({ colormap: 'viridis', value: { abs: ['$mon.p1~change'] }, domain: 'all' });
  });
  it('sizes by how far a deviation goes, and raises by which way', () => {
    expect(read(elevation, 'mon.Vm')).toEqual({ scale: [0, 2], value: '$mon.Vm', domain: 'all' });
    expect(read(elevation, 'mon.Vm~change')).toEqual({ scale: [0, 2], value: '$mon.Vm~change', domain: 'all', center: 0 });
    expect(read(radius, 'mon.Vm~percent')).toEqual({ scale: [3, 12], value: { abs: ['$mon.Vm~percent'] }, domain: 'all' });
  });
  it('fits case and state fields without assuming input limits', () => {
    expect(read(color, 'state.Vm')).toEqual({ colormap: 'rdbu', value: '$state.Vm' });
    expect(read(radius, 'state.Vm')).toEqual({ scale: [3, 12], value: '$state.Vm' });
    expect(by(color, 'params.kv')).toMatchObject({ palette: 'voltage', field: 'params.kv' });
    expect(read(color, 'params.type', { kind: 'text', categories: ['PQ', 'PV'] })).toMatchObject({ colormap: { kind: 'categorical', values: ['PQ', 'PV'] }, value: '$params.type' });
    expect(read(label, 'name', { kind: 'text' })).toBe('$name');
  });
  it('keeps comets stationary at zero and respects the direction of branch power', () => {
    expect(read(speed, 'mon.p1')).toEqual({ scale: [60, -60], value: '$mon.p1', domain: 'all', center: 0 });
    expect(read(speed, 'state.q2')).toEqual({ scale: [-60, 60], value: '$state.q2', center: 0 });
    expect(read(speed, 'mon.p1~change')).toEqual({ scale: [60, -60], value: '$mon.p1~change', domain: 'all', center: 0 });
  });
  it('pins measured ranges and centers, and uses signal units when no run is available', () => {
    const scale = (id: string, magnitude = false) => ({ ...by(elevation, id), ...magnitude && { magnitude, curve: linearCurve([0, 1], 'all', null) } }) as Scaled;
    expect(pinned(scale('params.kv'), [115, 500], 60)).toEqual([115, 500]);
    expect(pinned(scale('mon.Vm~change'), [-0.25, 0.125], 60)).toEqual([-0.25, 0.25]);
    expect(pinned(scale('mon.Vm'), null, 60)).toEqual([0.9, 1.1]);
    expect(pinned(scale('mon.Vm~percent', true), null, 60)).toEqual([0, 10]);
    expect(pinned(scale('derived.busFrequency'), null, 50)).toEqual([49, 51]);
  });
});

describe('an expression', () => {
  it('stays in the renderer’s own form while it is straight, and is worked out of the value otherwise', () => {
    const scale = { kind: 'scale', field: 'mon.Vm', magnitude: false, curve: reframe(fixed, 'all', null) } as const;
    const bent = JSON.stringify(draw(scale));
    expect(bent).not.toMatch(/anchors/);
    expect(bent).toContain('"domain":"all"');
    expect(draw({ ...scale, curve: linearCurve([3, 12], [69, 765], null) })).toEqual({ scale: [3, 12], value: '$mon.Vm', domain: [69, 765] });
    expect(draw({ kind: 'colormap', field: 'params.kv', magnitude: false, palette: 'viridis', curve: { ...fixed, anchors: [[1, 1], [2, 0.4], [3, 0]] } }))
      .toMatchObject({ colormap: 'viridis', domain: [0, 1] });
  });
  it('draws shared palettes as the settings and the ground have them', () => {
    expect(drawn('sequential', { ...look, sequential: ['#000000', '#ffffff'] })).toEqual({ kind: 'sequential', colors: ['#000000', '#ffffff'] });
    expect(drawn('voltage', look)).not.toEqual(drawn('voltage', { ...look, dark: true }));
    expect(drawn('twilight', look)).toBe('twilight');
  });
});

describe('palettes', () => {
  it('leads with diverging ones for a deviation, and offers no categories', () => {
    expect(palettes(false)[0]!.kind).toBe('sequential');
    expect(palettes(true)[0]!.kind).toBe('diverging');
    expect(palettes(true).map(map => map.name)).toContain('rdbu');
    expect(palettes(true).map(map => map.name)).not.toContain('tab10');
    expect(paletteLabel('rdbu')).toBe('Red / Blue');
  });
  it('uses the category names when present and the raw values otherwise', () => {
    const map = { kind: 'categorical' as const, values: ['A', 'B'], colors: ['red', 'blue'] };
    expect(categoryNames(map)).toEqual(['A', 'B']);
    expect(categoryNames({ ...map, categories: ['North', 'South'] })).toEqual(['North', 'South']);
  });
  it('gives every category a color of its own, and one more the first color free', () => {
    const map = categoryMap(Array.from({ length: 20 }, (_, i) => i)), { colors } = map;
    expect(new Set([...colors, nextCategory(map)]).size).toBe(21);
    expect(nextCategory({ ...map, colors: [String(colors[0]).toUpperCase(), colors[2]!] })).toBe(colors[1]);
  });
  it('previews a ramp as it blends, and categories side by side', () => {
    expect(rampCss(['#000000', '#ffffff'])).toBe('linear-gradient(in oklab to right, #000000, #ffffff)');
    expect(rampCss({ kind: 'sequential', colors: [[0, 'red'], [1, 'blue']] })).toBe('linear-gradient(in oklab to right, red 0%, blue 100%)');
    expect(rampCss({ kind: 'categorical', colors: ['red', 'blue'] })).toBe('linear-gradient(in oklab to right, red 0% 50%, blue 50% 100%)');
  });
});
