import { expect, it } from 'vitest';
import { colorScaleOf } from '../src/network/encoding.js';
import { diverges, paletteLabel, palettes, scaleTicks } from '../src/ramps.js';

it('leads with diverging palettes for a deviation, and offers no categories', () => {
  expect(palettes(false)[0]!.kind).toBe('sequential');
  expect(palettes(true)[0]!.kind).toBe('diverging');
  expect(palettes(true).map(map => map.name)).toContain('rdbu');
  expect(palettes(true).map(map => map.name)).not.toContain('tab10');
  expect(diverges('rdbu')).toBe(true);
  expect(diverges('viridis')).toBe(false);
  expect(paletteLabel('rdbu')).toBe('Red / Blue');
});

it('reads a mark\'s colormap as a scale, and names its values at their places', () => {
  expect(colorScaleOf({ colormap: 'rdbu', value: '$mon.Vm~change', domain: [-0.1, 0.1] })).toEqual({ field: 'mon.Vm~change', magnitude: false, map: 'rdbu', domain: [-0.1, 0.1] });
  expect(colorScaleOf({ colormap: 'viridis', value: '$params.kv', domain: 'all' })).toMatchObject({ domain: null });
  expect(colorScaleOf({ colormap: 'viridis', value: { abs: ['$derived.frequencyDeviation'] }, domain: [0, 0.2] }))
    .toMatchObject({ magnitude: true, domain: [0, 0.2] });
  // The values shown at each moment span it.
  expect(colorScaleOf({ colormap: 'viridis', value: '$mon.Vm' })).toMatchObject({ domain: null });
  expect(colorScaleOf('#123456')).toBeNull();
  expect(scaleTicks('rdbu', [-0.1, 0.1], true).map(tick => tick.text)).toEqual(['-0.1', '0', '+0.1']);
  expect(scaleTicks('rdbu', [0.8, 1.2], false).map(tick => tick.text)).toEqual(['0.8', '1', '1.2']);
  expect(scaleTicks('viridis', [60, 800], false).map(tick => tick.at)).toEqual([0, 1]);
  expect(scaleTicks('viridis', null, false).map(tick => tick.text)).toEqual(['Least', 'Most']);
});

it('labels each exact category at the center of its swatch', () => {
  const map = { kind: 'categorical' as const, values: ['A', 'B'], categories: ['North', 'South'], colors: ['red', 'blue'] };
  expect(scaleTicks(map, null, false)).toEqual([{ at: 0.25, text: 'North' }, { at: 0.75, text: 'South' }]);
});
