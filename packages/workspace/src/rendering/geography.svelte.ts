import { Tiles } from 'latkit';
import type { Library } from '@gridkit/library';
import { geographyFolder, naturalEarth } from '@gridkit/library/geography';
import type { Connection } from '../connection.svelte.js';
import { errorMessage } from '../errors.js';
import { geographies, type Preferences } from '../preferences/definitions.js';
import type { PreferencesState } from '../preferences/state.svelte.js';

/** The renderer's dataset names for the library's base map and its selected overlay. */
export const geographyNames = { library: 'geography', custom: 'custom-geography' } as const;

function tiles(library: Library, name: string, path: string) {
  return new Tiles(name, path.split('/').map(encodeURIComponent).join('/'), { fetch: (_url, range) => library.read(path, { range }) });
}

/**
 * A table of the geography under a map: the land it fills over the ocean, the water it fills over that land, or lines it draws;
 * drawn where `shown`.
 */
export interface GeographyLayer {
  readonly table: readonly [data: string, table: string];
  readonly kind: 'land' | 'water' | 'lines';
  readonly shown: boolean;
}

/** Every line layer of the library's archive. */
const archiveLines = [...new Set(Object.values(geographies).flat())];

/** The base map fills beneath the chosen lines. Retain hidden layers so switching presets can reuse decoded tiles. */
export function geographyOf(v: Preferences, { archive, custom }: { readonly archive: boolean; readonly custom: readonly string[] }): readonly GeographyLayer[] {
  if (!archive || v.geography === 'none') return [];
  const { library, custom: own } = geographyNames, chosen = v.geography;
  const lines = chosen === 'custom' ? custom.map(layer => ({ table: [own, layer + ':lines'] as const, kind: 'lines' as const, shown: true }))
    : archiveLines.map(layer => ({ table: [library, layer] as const, kind: 'lines' as const, shown: (geographies[chosen] as readonly string[]).includes(layer) }));
  return [{ table: [library, 'land'], kind: 'land', shown: v.networkOcean },
    { table: [library, 'lakes'], kind: 'water', shown: v.networkOcean }, ...lines];
}

/** Keep each library tile source across views and cases for as long as its library and filename stay current. */
export class Geography {
  readonly #preferences: PreferencesState;
  readonly #library: Connection<Library>;
  readonly #archive = $derived.by(() => {
    const library = this.#library.value;
    return library && tiles(library, geographyNames.library, naturalEarth.path);
  });
  readonly #customFile = $derived.by(() => {
    const v = this.#preferences.value;
    return v.geography === 'custom' ? v.geographyFile : '';
  });
  readonly #custom = $derived.by(() => {
    const library = this.#library.value;
    return library && this.#customFile ? tiles(library, geographyNames.custom, geographyFolder + this.#customFile) : null;
  });
  // The selected library archive describes its own layers.
  #described = $state.raw<{ readonly tiles: Tiles; readonly layers: readonly string[] } | null>(null);
  /** Any failure reading the selected archive's metadata. */
  failure = $state('');
  readonly #stop: () => void;

  constructor(library: Connection<Library>, preferences: PreferencesState) {
    this.#library = library;
    this.#preferences = preferences;
    this.#stop = $effect.root(() => {
      $effect(() => {
        const tiles = this.#custom;
        this.failure = '';
        if (!tiles) return;
        let current = true;
        tiles.describe().then(({ layers }) => { if (current) this.#described = { tiles, layers: layers.map(layer => layer.name) }; },
          (cause: unknown) => { if (current) this.failure = errorMessage(cause, 'The tiles could not be read.'); });
        return () => { current = false; };
      });
    });
  }

  /** What a map draws, which fills over its ocean or draws as lines. */
  readonly layers: readonly GeographyLayer[] = $derived.by(() => {
    const described = this.#described, custom = described && described.tiles === this.#custom ? described.layers : [];
    return geographyOf(this.#preferences.value, { archive: !!this.#archive, custom });
  });
  /** The tiles `layers` draw from. */
  readonly sources: readonly Tiles[] = $derived.by(() => {
    const drawn = new Set(this.layers.map(layer => layer.table[0]));
    return [this.#archive, this.#custom].filter(tiles => !!tiles && drawn.has(tiles.name)) as Tiles[];
  });

  dispose() { this.#stop(); }
}
