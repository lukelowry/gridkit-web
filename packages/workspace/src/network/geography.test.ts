import { expect, it, vi } from 'vitest';
import type { TilesOptions } from 'latkit';
import { LibraryError, type Library, type Catalog } from 'library';
import { Connection } from '../connection.svelte.js';
import { createPreferences } from '../preferences/state.svelte.js';
import { Geography, geographyOptions } from './geography.svelte.js';

vi.mock('latkit', async importOriginal => ({
  ...await importOriginal<typeof import('latkit')>(),
  Tiles: class { constructor(readonly name: string, readonly url: string, readonly options?: TilesOptions) {} },
}));

const catalog: Catalog = { files: [], geography: {
  default: 'region', sources: { local: { file: 'regions.pmtiles', land: 'continent' }, api: { url: 'https://example.org/tiles.json' } },
  views: { region: { label: 'Region', layers: { local: ['border'], api: ['river'] } } },
} };

it('resolves a saved view against the current library', () => {
  expect(geographyOptions(catalog.geography, 'unknown').selected.label).toBe('Region');
  expect(geographyOptions(catalog.geography, 'none').sources).toEqual([]);
  expect(geographyOptions(undefined, 'region').selected.key).toBe('none');
});

it('combines sources and drops the cached directory when an archive changes', async () => {
  const library = new Connection<Library>(async () => null), preferences = createPreferences('{}');
  const geography = new Geography(library, preferences);
  expect([geography.layers, geography.sources]).toEqual([[], []]);
  const read = vi.fn(async () => new File(['bytes'], 'regions.pmtiles'));
  library.value = { catalog, refresh: async () => catalog, read };
  const [archive, api] = geography.sources as unknown as [{ name: string; options: Required<TilesOptions> }, { url: string }];
  expect(api.url).toBe('https://example.org/tiles.json');
  expect(geography.layers.map(layer => layer.table[1])).toEqual(['continent:polygons', 'border:lines', 'river:lines']);
  const fetch = () => archive.options.fetch('regions.pmtiles', [0, 16384]);
  await fetch();
  expect(read).toHaveBeenCalledWith('geography/regions.pmtiles', { range: [0, 16384], revision: {} });
  read.mockRejectedValueOnce(new LibraryError('changed', 'Changed'));
  await expect(fetch()).rejects.toMatchObject({ name: 'AbortError' });
  expect(geography.sources[0]).not.toBe(archive);
});
