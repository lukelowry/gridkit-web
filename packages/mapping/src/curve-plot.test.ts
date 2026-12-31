import { expect, it } from 'vitest';
import { curveValue, linearCurve, type Curve } from './curve.js';
import { nearestInput, trace } from './curve-plot.js';

it('measures the hit radius in screen pixels, including on steep or reversed segments', () => {
  const line = trace(linearCurve([8, 2], [10, 20], null), [10, 20], [2, 8]);
  expect(line).toEqual([[0, 1], [1, 0]]);
  expect(nearestInput(line, 100, 400, 58, 200, 9)).toBeCloseTo(0.505, 3);
  expect(nearestInput(line, 100, 400, 60, 200, 9)).toBeUndefined();
});

it('follows smoothed gain between anchors and respects a nonzero input domain', () => {
  const curve: Curve = { interpolation: 'pchip', domain: 'fixed', anchors: [[10, 0], [12, 1], [13, 1], [14, 0]] };
  const line = trace(curve, [10, 14], [0, 1]);
  const y = curveValue(curve, 11) * 200;
  expect(nearestInput(line, 400, 200, 100, y, 9)).toBeCloseTo(.25, 5);
  expect(nearestInput(line, 400, 200, 100, 100, 9)).toBeUndefined();
  expect(nearestInput(line, 400, 200, 250, 196, 9)).toBeCloseTo(.625);
});
