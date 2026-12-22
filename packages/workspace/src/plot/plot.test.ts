import { expect, it } from 'vitest';
import type { Channel } from 'formats';
import { quantitiesOf } from '../simulation/channels.js';
import { linearCurve } from '../network/curve.js';
import { curvedPalette } from '../ramps.js';
import { colorDomain, traceColorSource } from './plot.js';

it('scales color by the measured quantity wherever it is drawn, and spans time over the run', () => {
  const channel: Channel = { row: 0, element: { collection: 'buses', id: 'a' }, column: 'aVr', output: 'Vr', unit: 'p.u.', label: 'a' };
  const [q] = quantitiesOf([channel]);
  expect(traceColorSource('x', null, q!, null, 'change')).toEqual(traceColorSource('time', q!, null, null, 'value'));
  const raw = traceColorSource('series', null, q!, q!, 'change');
  expect(raw).toEqual(traceColorSource('x', q!, null, null, 'value'));
  expect(raw?.key).not.toBe(traceColorSource('value', null, q!, null, 'change')?.key);
  // Without a range, a value spans every value it takes, and time the run.
  const auto = linearCurve([0, 1], 'all', null);
  expect(colorDomain(linearCurve([0, 1], 'all', 0))).toEqual({ domain: 'all', center: 0 });
  expect(colorDomain(auto, [0, 20])).toEqual({ domain: [0, 20] });
  expect(colorDomain(linearCurve([0, 1], [-1, 1], null), [0, 20])).toEqual({ domain: [-1, 1] });
  const constant = colorDomain(auto, [2, 2]).domain;
  expect(constant[0]).toBeLessThan(2);
  expect(constant[1]).toBeGreaterThan(2);
});

it('bakes a non-monotone color curve once and keeps an identity ramp native', () => {
  const map = { kind: 'sequential' as const, colors: ['red', '#0000ff'] };
  const resolve = (css: string) => css === 'red' ? '#ff0000' : null;
  const identity = linearCurve([0, 1], 'all', null);
  expect(curvedPalette(map, identity, resolve)).toBe(map);
  const curve = { domain: 'fixed', interpolation: 'pchip', anchors: [[-2, 0], [0, 1], [2, 0]] } as const;
  const ramp = curvedPalette(map, curve, resolve);
  expect(curvedPalette(map, curve, resolve)).toBe(ramp);
  expect(typeof ramp === 'object' && [ramp.colors[0], ramp.colors[127], ramp.colors[255]]).toEqual(['#ff0000', '#0000ff', '#ff0000']);
});
