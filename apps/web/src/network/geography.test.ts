import { Tiles } from 'latkit';
import { afterEach, assert, expect, it, vi } from 'vitest';
import { geography, geographyLayers, geographyOptions, loadGeography } from './geography.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('restores fills on their own dataset without changing the boundaries or fetching the map again', async () => {
  const style = geographyOptions({}, 'states').style!, { url } = style;
  const fetch = vi.fn(async () => new Response('map'));
  vi.stubGlobal('fetch', fetch);
  vi.spyOn(Tiles.prototype, 'describe').mockResolvedValue({ attribution: null, zooms: null, bounds: null, layers: [] });

  const [map, shared] = await Promise.all([loadGeography(url), loadGeography(url)]);
  assert.isDefined(map);
  expect(shared).toBe(map);
  expect(geography(url)).toBe(map);
  expect(fetch).toHaveBeenCalledTimes(1);

  const full = geographyLayers(map, style, true);
  const outlines = geographyLayers(map, style, false);
  expect(outlines.map(layer => layer.table.name)).toEqual(['coastline:lines', 'country_boundaries:lines', 'state_province_boundaries:lines']);
  expect(outlines.every(layer => layer.kind === 'lines' && layer.table.source === map.lines)).toBe(true);
  expect(map.fills.name).not.toBe(map.lines.name);
  expect(full).toEqual([
    { table: map.fills.table('land:polygons'), kind: 'land' },
    { table: map.fills.table('lakes:polygons'), kind: 'water' },
    ...outlines,
  ]);
  expect(geographyLayers(map, style, true)[0]!.table.source).toBe(full[0]!.table.source);
});
