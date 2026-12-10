import { expect, it, vi } from 'vitest';
import type { TilesOptions } from 'latkit';
import type { Library } from '@gridkit/library';
import { Connection } from '../connection.svelte.js';
import { defaults } from '../preferences/definitions.js';
import { createPreferences } from '../preferences/state.svelte.js';
import { Geography, geographyOf } from './geography.svelte.js';

vi.mock('latkit', async importOriginal => ({
  ...await importOriginal<typeof import('latkit')>(),
  Tiles: class { constructor(readonly name: string, readonly url: string, readonly options?: TilesOptions) {} },
}));

it('draws a choice\'s layers of the library\'s archive over its land and lakes, unless the ocean is off or no map is drawn', () => {
  const layers = (stored: object, archive = true, custom: string[] = []) => geographyOf({ ...defaults, ...stored }, { archive, custom });
  const shown = (stored: object) => layers(stored).filter(layer => layer.shown).map(layer => layer.table[1]);
  // States and provinces by default: grids are regional, and their own lines are what a map is read against.
  expect(shown({})).toEqual(['land', 'lakes', 'coastline', 'borders', 'states']);
  expect(shown({ geography: 'water', networkOcean: false })).toEqual(['coastline', 'rivers', 'shores']);
  // Every layer of the archive stays, hidden where not chosen: choosing again redraws what its tiles hold.
  expect(layers({ geography: 'coastlines', networkOcean: false }).map(layer => [layer.kind, ...layer.table])).toEqual([
    ['land', 'geography', 'land'], ['water', 'geography', 'lakes'], ['lines', 'geography', 'coastline'], ['lines', 'geography', 'borders'],
    ['lines', 'geography', 'states'], ['lines', 'geography', 'rivers'], ['lines', 'geography', 'shores']]);
  expect(layers({ geography: 'none' })).toEqual([]);
  expect(layers({}, false)).toEqual([]);
  // The user's own tiles draw every layer they list as lines, over the archive's land and lakes where the library has it.
  const custom = { geography: 'custom', geographyUrl: 'https://example.test/borders.pmtiles' };
  expect(layers(custom, true, ['borders']).map(layer => [layer.kind, ...layer.table, layer.shown])).toEqual([['land', 'geography', 'land', true],
    ['water', 'geography', 'lakes', true], ['lines', 'custom-geography', 'borders:lines', true]]);
  expect(layers(custom, false, ['borders']).map(layer => layer.table)).toEqual([['custom-geography', 'borders:lines']]);
});

it('reads the archive from the library a range at a time, while the library is connected', async () => {
  const library = new Connection<Library>(async () => null), preferences = createPreferences('{}');
  const geography = new Geography(library, preferences);
  try {
    expect([geography.layers, geography.sources]).toEqual([[], []]);
    const read = vi.fn(async () => new File(['bytes'], 'natural-earth.pmtiles'));
    library.value = { list: async () => [], read };
    const [archive] = geography.sources as unknown as [{ name: string; url: string; options: Required<TilesOptions> }];
    expect([archive.name, archive.url]).toEqual(['geography', 'natural-earth.pmtiles']);
    await archive.options.fetch('natural-earth.pmtiles', [0, 16384]);
    expect(read).toHaveBeenCalledWith('natural-earth.pmtiles', { range: [0, 16384] });
    expect(geography.layers.filter(layer => layer.shown).map(layer => layer.table[1])).toEqual(['land', 'lakes', 'coastline', 'borders', 'states']);
  } finally { geography.dispose(); }
});
