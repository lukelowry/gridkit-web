import { Tiles } from 'latkit';
import type { Library } from '@gridkit/library';
import type { Connection } from '../connection.svelte.js';
import { errorMessage } from '../errors.js';
import { geographies, type Preferences } from '../preferences/definitions.js';
import type { PreferencesState } from '../preferences/state.svelte.js';

/** The library's geography: Natural Earth's themes at 1:50m in one PMTiles archive, a layer each, built by `pnpm build:geography`. */
const archive = 'natural-earth.pmtiles';
/** The datasets the geography draws as: the library's archive, and the user's own tiles. */
export const geographyNames = { library: 'geography', custom: 'custom-geography' } as const;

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

/**
 * The geography a map draws under its network as `v` chooses: a choice's layers of the library's archive, or every layer of the
 * user's own tiles, drawn as lines; and under them, where the ocean shows, the archive's land and its lakes, which fill again over
 * the land that holds them. Without the archive, only the user's own tiles draw. Each of the archive's layers stays, hidden where
 * not chosen, so choosing again draws from the tiles as they are, never decoding them anew.
 */
export function geographyOf(v: Preferences, { archive, custom }: { readonly archive: boolean; readonly custom: readonly string[] }): readonly GeographyLayer[] {
  if (v.geography === 'none') return [];
  const { library, custom: own } = geographyNames, chosen = v.geography;
  const lines = chosen === 'custom' ? custom.map(layer => ({ table: [own, layer + ':lines'] as const, kind: 'lines' as const, shown: true }))
    : archive ? archiveLines.map(layer => ({ table: [library, layer] as const, kind: 'lines' as const, shown: (geographies[chosen] as readonly string[]).includes(layer) })) : [];
  return [...archive ? [{ table: [library, 'land'], kind: 'land', shown: v.networkOcean } as const,
    { table: [library, 'lakes'], kind: 'water', shown: v.networkOcean } as const] : [], ...lines];
}

/**
 * The tiles a map draws its geography from: the library's archive while the library is connected, and the user's own tiles while
 * they are chosen. Each keeps what it fetched while it lives, so a view opened again, or another case, fetches nothing twice.
 */
export class Geography {
  readonly #preferences: PreferencesState;
  readonly #library: Connection<Library>;
  readonly #archive = $derived.by(() => {
    const library = this.#library.value;
    return library && new Tiles(geographyNames.library, archive, { fetch: (_url, range) => library.read(archive, { range }) });
  });
  readonly #url = $derived.by(() => { const v = this.#preferences.value; return v.geography === 'custom' ? v.geographyUrl : ''; });
  readonly #custom = $derived(this.#url ? new Tiles(geographyNames.custom, this.#url) : null);
  // The user's tiles' layers, as their index lists them.
  #described = $state.raw<{ readonly tiles: Tiles; readonly layers: readonly string[] } | null>(null);
  /** Why the user's own tiles can't be drawn; '' where they can. */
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
