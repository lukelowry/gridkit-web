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

/** Reuse tile directories across views. A replaced archive needs a new directory and validator. */
export class Geography {
  readonly #library: Connection<Library>;
  readonly #preferences: PreferencesState;
  #revision = $state(0);

  constructor(library: Connection<Library>, preferences: PreferencesState) {
    this.#library = library;
    this.#preferences = preferences;
  }

  readonly #config = $derived.by(() => this.#library.value ? casesOf(this.#library.value).catalog.geography : undefined);
  readonly #selection = $derived.by(() => geographyOptions(this.#config, this.#preferences.value.geography));
  readonly #tiles = $derived.by(() => {
    void this.#revision;
    const library = this.#library.value;
    const tiles = new Map<string, Tiles>();
    if (library) for (const [key, source] of Object.entries(this.#config?.sources ?? {})) {
      tiles.set(key, this.#create(library, 'geography-' + key, source));
    }
    return tiles;
  });

  retry() { this.#revision++; }

  #create(library: Library, name: string, source: GeographySource): Tiles {
    if ('url' in source) return new Tiles(name, source.url);
    const path = 'geography/' + source.file, revision = {};
    const tiles: Tiles = new Tiles(name, 'geography/' + encodeURIComponent(source.file), {
      fetch: async (_url, range) => {
        try { return await library.read(path, { range, revision }); }
        catch (error) {
          if (!(error instanceof LibraryError && error.code === 'changed')) throw error;
          if (this.sources.includes(tiles)) this.#revision++;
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
  readonly sources: readonly Tiles[] = $derived(this.#selection.sources.map(({ key }) => this.#tiles.get(key)!));
  readonly attribution = $derived([...new Set(this.#selection.sources.map(({ source }) => source.attribution).filter(Boolean))].join(', '));
}
