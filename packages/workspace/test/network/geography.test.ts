import { expect, it, vi } from 'vitest';
import type { TilesOptions } from 'latkit';
import { LibraryError, type Library, type Inventory } from 'library';
import { Connection } from '../../src/connection.svelte.js';
import { createPreferences } from '../../src/preferences/state.svelte.js';
import { Geography, geographyOptions } from '../../src/network/geography.svelte.js';

vi.mock('latkit', async importOriginal => ({
  ...await importOriginal<typeof import('latkit')>(),
  Tiles: class { constructor(readonly name: string, readonly url: string, readonly options?: TilesOptions) {} },
}));

const inventory: Inventory = { files: [], geography: {
  default: 'region', sources: { local: { file: 'regions.pmtiles', land: 'continent' }, api: { url: 'https://example.org/tiles.json' } },
  views: { region: { label: 'Region', layers: { local: ['border'], api: ['river'] } } },
} };

it('resolves a saved view against the current library', () => {
  expect(geographyOptions(inventory.geography, 'unknown').selected.label).toBe('Region');
  expect(geographyOptions(inventory.geography, 'none').sources).toEqual([]);
  expect(geographyOptions(undefined, 'region').selected.key).toBe('none');
});

it('combines sources and drops the cached directory when a map file changes', async () => {
  const library = new Connection<Library>(async () => null), preferences = createPreferences('{}');
  const geography = new Geography(() => library.value && { library: library.value, inventory }, preferences);
  expect([geography.layers, geography.sources]).toEqual([[], []]);
  const read = vi.fn(async () => new File(['bytes'], 'regions.pmtiles'));
  library.value = { inventory, refresh: async () => inventory, read };
  const [mapFile, api] = geography.sources as unknown as [{ name: string; options: Required<TilesOptions> }, { url: string }];
  expect(api.url).toBe('https://example.org/tiles.json');
  expect(geography.layers.map(layer => layer.table[1])).toEqual(['continent:polygons', 'border:lines', 'river:lines']);
  const fetch = () => mapFile.options.fetch('regions.pmtiles', [0, 16384]);
  await fetch();
  expect(read).toHaveBeenCalledWith('geography/regions.pmtiles', { range: [0, 16384], revision: {} });
  read.mockRejectedValueOnce(new LibraryError('changed', 'Changed'));
  await expect(fetch()).rejects.toMatchObject({ name: 'AbortError' });
  expect(geography.sources[0]).not.toBe(mapFile);
  expect(geography.sources[1]).toBe(api);
});
