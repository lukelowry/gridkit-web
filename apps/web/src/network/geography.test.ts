import { expect, it } from 'vitest';
import { geographyLayers, geographyOptions } from './geography.js';

it('keeps all boundaries when fills are disabled and restores land and lakes beneath them', () => {
  const { style } = geographyOptions({}, 'states');
  const lines = geographyLayers('map', style!, false);
  expect(lines).toEqual([
    { table: ['map', 'coastline:lines'], kind: 'lines' },
    { table: ['map', 'country_boundaries:lines'], kind: 'lines' },
    { table: ['map', 'state_province_boundaries:lines'], kind: 'lines' },
  ]);
  expect(geographyLayers('map', style!, true)).toEqual([
    { table: ['map', 'land:polygons'], kind: 'land' },
    { table: ['map', 'lakes:polygons'], kind: 'water' },
    ...lines,
  ]);
});
