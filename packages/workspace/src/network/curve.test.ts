import { expect, it } from 'vitest';
import { curveValue, linearCurve, outputExtent, reframe, rescaleOutputs, validateCurve, type Curve } from './curve.js';
import { drawEncoding, encodingOf, nodeOf } from './encoding.js';
import { networkOption } from './fields.js';
import { optionReads } from './expressions.js';

const fixed: Curve = { domain: 'fixed', interpolation: 'pchip', anchors: [[0.9, 14], [0.97, 5], [1.03, 5], [1.1, 14]] };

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
  expect(() => nodeOf({ kind: 'scale', field: 'params.kv', magnitude: false,
    curve: { ...fixed, anchors: [[0, 1], [1, -1], [2, 1]] } }, 'nonnegative')).toThrow('at least 0');
  expect(() => nodeOf({ kind: 'colormap', colormap: 'viridis', field: 'params.kv', magnitude: false, curve: fixed })).toThrow('between');
});

it('keeps one editable source and compiles the curve only after replacing sampled fields', () => {
  const encoding = { kind: 'scale', field: 'mon.Vm', magnitude: false, curve: reframe(fixed, 'all', null) } as const;
  const node = nodeOf(encoding);
  expect(encodingOf(node, 'number')).toEqual(encoding);
  expect([...optionReads('radius', node).fields]).toEqual(['mon.Vm']);
  const table = { table: 'Bus', available: new Set<string>(), baseHz: 60 };
  expect(networkOption(node, table, 4, 'radius')).toBe(4);
  table.available.add('Vm');
  const drawn = JSON.stringify(networkOption(node, table, 4, 'radius'));
  expect(drawn).not.toMatch(/mon\.Vm|anchors/);
  expect(drawn).toContain('"domain":"all"');
  const color = { kind: 'colormap', field: 'params.kv', magnitude: false, colormap: 'viridis',
    curve: { ...fixed, anchors: [[1, 1], [2, 0.4], [3, 0]] } } as const;
  expect(encodingOf(nodeOf(color), 'color')).toEqual(color);
  expect(drawEncoding(nodeOf(color))).toMatchObject({ colormap: 'viridis', domain: [0, 1] });
});

it('rescales all outputs without changing the curve shape or input positions', () => {
  const curve = { ...fixed, anchors: [[-1, 6], [0, 2], [1, 10], [3, 6]] } as const;
  expect(outputExtent(curve)).toEqual([2, 10]);
  const next = rescaleOutputs(curve, [-1, 1]);
  expect(next).toEqual({ ...curve, anchors: [[-1, 0], [0, -1], [1, 1], [3, 0]] });
  for (const x of [-1, -.5, 0, .25, 1, 1.5, 3]) {
    expect(curveValue(next, x)).toBeCloseTo((curveValue(curve, x) - 6) / 4);
  }
  const reverse = linearCurve([10, -10], 'all', 0);
  expect(rescaleOutputs(reverse, [2, 8])).toEqual(linearCurve([8, 2], 'all', 0));
  expect(rescaleOutputs(linearCurve([2, 2], 'shown', null), [1, 3])).toEqual(linearCurve([1, 3], 'shown', null));
  expect(() => rescaleOutputs(curve, [3, 3])).toThrow(/increasing/);
  expect(() => rescaleOutputs(curve, [-1, Infinity])).toThrow(/increasing/);
});
