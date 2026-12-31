import { Tiles } from 'latkit';
import { afterEach, assert, expect, it, vi } from 'vitest';
import { geography, geographyLayers, geographyOptions, loadGeography } from './geography.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('reads a map once, and draws every choice of it from the same datasets', async () => {
  const style = geographyOptions(undefined, 'states').style!, { url } = style, fetch = vi.fn(async () => new Response('map'));
  vi.stubGlobal('fetch', fetch);
  vi.spyOn(Tiles.prototype, 'describe').mockResolvedValue({ attribution: null, zooms: null, bounds: null, layers: [] });
  expect(geography(url)).toBeUndefined();
  const [map, shared] = await Promise.all([loadGeography(url), loadGeography(url)]);
  assert.isDefined(map);
  expect(shared).toBe(map);
  expect(geography(url)).toBe(map);
  expect(fetch).toHaveBeenCalledTimes(1);

  const outlines = geographyLayers(map, style, false);
  expect(outlines.map(({ table }) => table.name)).toEqual(['coastline:lines', 'country_boundaries:lines', 'state_province_boundaries:lines']);
  expect(outlines.every(({ kind, table }) => kind === 'lines' && table.source === map.lines)).toBe(true);
  expect(map.fills.name).not.toBe(map.lines.name);
  expect(geographyLayers(map, style, true)).toEqual([
    { table: map.fills.table('land:polygons'), kind: 'land' }, { table: map.fills.table('lakes:polygons'), kind: 'water' }, ...outlines]);
});

it('asks again for a map that could not be read', async () => {
  const fetch = vi.fn(async () => new Response(null, { status: 503 })), url = 'https://maps.example/region.pmtiles';
  vi.stubGlobal('fetch', fetch);
  vi.spyOn(console, 'debug').mockImplementation(() => {});
  expect(await loadGeography(url)).toBeUndefined();
  expect(geography(url)).toBeUndefined();
  await loadGeography(url);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('offers a site\'s maps beside the page\'s own, and falls back to states where none has the key', () => {
  const region = { url: 'https://maps.example/region.pmtiles', label: 'Region', lines: ['rivers'] };
  const { choices, selected, style } = geographyOptions({ region }, 'region');
  expect(choices.map(({ key }) => key)).toEqual(['none', 'countries', 'states', 'coastlines', 'water', 'region']);
  expect([selected, style]).toEqual([{ key: 'region', label: 'Region' }, region]);
  expect(geographyOptions(undefined, 'region').selected.key).toBe('states');
  expect(geographyOptions(undefined, 'none').style).toBeUndefined();
});
