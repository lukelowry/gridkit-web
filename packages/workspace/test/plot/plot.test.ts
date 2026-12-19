import { expect, it } from 'vitest';
import type { Channel } from 'solver';
import { quantitiesOf } from '../../src/simulation/channels.js';
import { colorDomain, traceColorSource } from '../../src/plot/plot.js';

it('scales color by the measured quantity wherever it is drawn, and spans time over the run', () => {
  const channel: Channel = { row: 0, element: { collection: 'buses', id: 'a' }, column: 'aVr', output: 'Vr', unit: 'p.u.', label: 'a' };
  const [q] = quantitiesOf([channel]);
  expect(traceColorSource('x', null, q!, null, 'change')).toEqual(traceColorSource('time', q!, null, null, 'value'));
  const raw = traceColorSource('series', null, q!, q!, 'change');
  expect(raw).toEqual(traceColorSource('x', q!, null, null, 'value'));
  expect(raw?.key).not.toBe(traceColorSource('value', null, q!, null, 'change')?.key);
  // Without a range, a value spans every value it takes, and time the run.
  expect(colorDomain({ centerZero: true })).toEqual({ domain: 'all', center: 0 });
  expect(colorDomain(undefined, [0, 20])).toEqual({ domain: [0, 20] });
  expect(colorDomain({ range: [-1, 1] }, [0, 20])).toEqual({ domain: [-1, 1] });
  expect(colorDomain({ range: [0, 1], centerZero: true })).toEqual({ domain: [0, 1] });
  const constant = colorDomain({ range: [2, 2] }).domain;
  expect(constant[0]).toBeLessThan(2);
  expect(constant[1]).toBeGreaterThan(2);
});
