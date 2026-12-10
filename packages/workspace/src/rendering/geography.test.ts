import { expect, it, vi } from 'vitest';
import { openAsBlob } from 'node:fs';
import { loadTestLatkit } from '../../test/latkit.js';
import type { TilesOptions } from 'latkit';
import type { Library } from '@gridkit/library';
import { naturalEarth } from '@gridkit/library/geography';
import { Connection } from '../connection.svelte.js';
import { defaults } from '../preferences/definitions.js';
import { createPreferences } from '../preferences/state.svelte.js';
import { Geography, geographyOf } from './geography.svelte.js';

vi.mock('latkit', async importOriginal => ({
  ...await importOriginal<typeof import('latkit')>(),
  Tiles: class { constructor(readonly name: string, readonly url: string, readonly options?: TilesOptions) {} },
}));

it('reads the published layer names from the built map and its browser fixture', async () => {
  await loadTestLatkit();
  const { Tiles } = await vi.importActual<typeof import('latkit')>('latkit');
  for (const path of ['../../../../library/' + naturalEarth.path, '../../../ui/test/fixtures/geography.pmtiles']) {
    const file = await openAsBlob(new URL(path, import.meta.url));
    const tiles = new Tiles('geography', naturalEarth.path, { fetch: async (_url, range) => range ? file.slice(...range) : file });
    const { layers } = await tiles.describe();
    expect(layers.map(layer => layer.name).sort()).toEqual([...naturalEarth.layers].sort());
  }
});

it('draws a choice\'s layers of the library\'s archive over its land and lakes, unless the ocean is off or no map is drawn', () => {
  const layers = (stored: object, archive = true, custom: string[] = []) => geographyOf({ ...defaults, ...stored }, { archive, custom });
  const shown = (stored: object) => layers(stored).filter(layer => layer.shown).map(layer => layer.table[1]);
  // States and provinces by default: grids are regional, and their own lines are what a map is read against.
  expect(shown({})).toEqual(['land', 'lakes', 'coastline', 'country_boundaries', 'state_province_boundaries']);
  expect(shown({ geography: 'water', networkOcean: false })).toEqual(['coastline', 'rivers', 'lake_shores']);
  // Every layer of the archive stays, hidden where not chosen: choosing again redraws what its tiles hold.
  expect(layers({ geography: 'coastlines', networkOcean: false }).map(layer => [layer.kind, ...layer.table])).toEqual([
    ['land', 'geography', 'land'], ['water', 'geography', 'lakes'], ['lines', 'geography', 'coastline'], ['lines', 'geography', 'country_boundaries'],
    ['lines', 'geography', 'state_province_boundaries'], ['lines', 'geography', 'rivers'], ['lines', 'geography', 'lake_shores']]);
  expect(layers({ geography: 'none' })).toEqual([]);
  expect(layers({}, false)).toEqual([]);
  // The user's own tiles draw every layer they list as lines, over the archive's land and lakes where the library has it.
  const custom = { geography: 'custom', geographyFile: 'borders.pmtiles' };
  expect(layers(custom, true, ['borders']).map(layer => [layer.kind, ...layer.table, layer.shown])).toEqual([['land', 'geography', 'land', true],
    ['water', 'geography', 'lakes', true], ['lines', 'custom-geography', 'borders:lines', true]]);
  expect(layers(custom, false, ['borders'])).toEqual([]);
});

it('reads the archive from the library a range at a time, while the library is connected', async () => {
  const library = new Connection<Library>(async () => null), preferences = createPreferences('{}');
  const geography = new Geography(library, preferences);
  try {
    expect([geography.layers, geography.sources]).toEqual([[], []]);
    const read = vi.fn(async () => new File(['bytes'], 'map.pmtiles'));
    library.value = { list: async () => [], read };
    const [archive] = geography.sources as unknown as [{ name: string; url: string; options: Required<TilesOptions> }];
    expect([archive.name, archive.url]).toEqual(['geography', naturalEarth.path]);
    await archive.options.fetch(naturalEarth.path, [0, 16384]);
    expect(read).toHaveBeenCalledWith(naturalEarth.path, { range: [0, 16384] });
    expect(geography.layers.filter(layer => layer.shown).map(layer => layer.table[1])).toEqual(['land', 'lakes', 'coastline', 'country_boundaries', 'state_province_boundaries']);
  } finally { geography.dispose(); }
});
