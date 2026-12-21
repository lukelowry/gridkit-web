import { expect, it } from 'vitest';
import { categoryNames, paletteLabel, palettes } from './ramps.js';

it('leads with diverging palettes for a deviation, and offers no categories', () => {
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
