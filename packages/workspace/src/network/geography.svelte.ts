import { Tiles } from 'latkit';
import { LibraryError, type Library, type GeographyConfig, type GeographySource } from 'library';
import type { Connection } from '../connection.svelte.js';
import { casesOf } from '../library/cases.svelte.js';
import type { PreferencesState } from '../preferences/state.svelte.js';

export interface GeographyLayer {
  readonly table: readonly [data: string, table: string];
  readonly kind: 'land' | 'water' | 'lines';
  readonly shown: boolean;
}

export function geographyOptions(config: GeographyConfig | undefined, preference: string) {
  const choices = [{ key: 'none', label: 'None' }, ...Object.entries(config?.views ?? {}).map(([key, { label }]) => ({ key, label }))];
  const selected = choices.find(({ key }) => key === preference) ?? choices.find(({ key }) => key === config?.default) ?? choices[0]!;
  const view = config?.views[selected.key];
  const sources = Object.entries(view?.layers ?? {}).map(([key, layers]) => ({ key, layers, source: config!.sources[key]! }));
  return { choices, selected, sources, ocean: sources.some(({ source }) => !!source.land) };
}

const locationOf = (source: GeographySource) => 'url' in source ? source.url : 'geography/' + source.file;

/** Reuse tile directories across views. A replaced map file needs a new directory and validator. */
export class Geography {
  readonly #library: Connection<Library>;
  readonly #preferences: PreferencesState;
  #revision = $state(0);
  #cache = new Map<string, { library: Library; path: string; tiles: Tiles }>();

  constructor(library: Connection<Library>, preferences: PreferencesState) {
    this.#library = library;
    this.#preferences = preferences;
  }

  readonly #config = $derived.by(() => this.#library.value ? casesOf(this.#library.value).inventory.geography : undefined);
  readonly #selection = $derived.by(() => geographyOptions(this.#config, this.#preferences.value.geography));
  readonly sources: readonly Tiles[] = $derived.by(() => {
    void this.#revision;
    const library = this.#library.value;
    const sources = this.#config?.sources;
    for (const [key, cached] of this.#cache) {
      const source = sources?.[key];
      if (cached.library !== library || !source || cached.path !== locationOf(source)) this.#cache.delete(key);
    }
    if (!library) return [];
    return this.#selection.sources.map(({ key, source }) => {
      const cached = this.#cache.get(key);
      if (cached) return cached.tiles;
      const tiles = this.#create(library, key, source);
      this.#cache.set(key, { library, path: locationOf(source), tiles });
      return tiles;
    });
  });

  retry() {
    for (const { key } of this.#selection.sources) this.#cache.delete(key);
    this.#revision++;
  }

  #create(library: Library, key: string, source: GeographySource): Tiles {
    const name = 'geography-' + key;
    if ('url' in source) return new Tiles(name, source.url);
    const path = locationOf(source), revision = {};
    const tiles: Tiles = new Tiles(name, 'geography/' + encodeURIComponent(source.file), {
      fetch: async (_url, range) => {
        try { return await library.read(path, { range, revision }); }
        catch (error) {
          if (!(error instanceof LibraryError && error.code === 'changed')) throw error;
          if (this.#cache.get(key)?.tiles === tiles) {
            this.#cache.delete(key);
            this.#revision++;
          }
          throw new DOMException('The map was replaced.', 'AbortError');
        }
      },
    });
    return tiles;
  }

  readonly layers: readonly GeographyLayer[] = $derived.by(() => {
    const fills: GeographyLayer[] = [], lines: GeographyLayer[] = [];
    const shown = this.#preferences.value.networkOcean;
    for (const { key, source, layers } of this.#selection.sources) {
      const name = 'geography-' + key;
      for (const kind of ['land', 'water'] as const) {
        if (source[kind]) fills.push({ table: [name, source[kind] + ':polygons'], kind, shown });
      }
      for (const layer of layers) lines.push({ table: [name, layer + ':lines'], kind: 'lines', shown: true });
    }
    return [...fills, ...lines];
  });
  readonly attribution = $derived([...new Set(this.#selection.sources.map(({ source }) => source.attribution).filter(Boolean))].join(', '));
}
