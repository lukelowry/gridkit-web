import { Tiles, type Table, type TilesOptions } from 'latkit';
import { renderSignal } from 'renderer';

/** A map to draw under a case: the layers of an archive that are its lines, and those it fills. */
export interface MapStyle {
  readonly url: string;
  readonly label: string;
  readonly attribution?: string;
  readonly lines: readonly string[];
  readonly land?: string;
  readonly water?: string;
}
const earth = {
  url: new URL('./natural-earth-50m.pmtiles', import.meta.url).href,
  land: 'land', water: 'lakes', attribution: 'Made with Natural Earth',
};
const countries = ['coastline', 'country_boundaries'];
const styles: Readonly<Record<string, MapStyle>> = {
  countries: { ...earth, label: 'Countries', lines: countries },
  states: { ...earth, label: 'States and provinces', lines: [...countries, 'state_province_boundaries'] },
  coastlines: { ...earth, label: 'Coastlines', lines: ['coastline'] },
  water: { ...earth, label: 'Rivers and lakes', lines: ['coastline', 'rivers', 'lake_shores'] },
};

/** The maps to choose from, the page's own and the site's `maps`, and the one `key` names. None has no style. */
export function geographyOptions(maps: Readonly<Record<string, MapStyle>> | undefined, key: string) {
  const views = { ...styles, ...maps };
  const choices = [{ key: 'none', label: 'None' }, ...Object.entries(views).map(([key, { label }]) => ({ key, label }))];
  const selected = choices.find(item => item.key === key) ?? choices.find(item => item.key === 'states')!;
  return { choices, selected, style: views[selected.key] };
}

export interface Geography { readonly url: string; readonly lines: Tiles; readonly fills: Tiles }
const archives = new Map<string, Promise<Geography | undefined>>(), loaded = new Map<string, Geography>();
/** The archive at `url`, once it has loaded. */
export const geography = (url: string) => loaded.get(url);

// Only whole archives are drawn: reading a tile never waits for the network.
async function read(url: string) {
  const signal = renderSignal(), response = await fetch(url, { signal });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  const file = await response.blob();
  // Each dataset keeps its geometry. Adding polygons back to one of lines briefly leaves their marks without any, while latkit decodes
  // the tiles. Both read the same file.
  const options: TilesOptions = { fetch: async (_, range) => range ? file.slice(...range) : file };
  const lines = new Tiles('boundaries', url, options), fills = new Tiles('fills', url, options);
  await Promise.all([lines.describe({ signal }), fills.describe({ signal })]);
  const archive = { url, lines, fills };
  loaded.set(url, archive);
  return archive;
}
/** Reads the archive at `url` once. A map that cannot be read is left out, and is asked for again the next time. */
export function loadGeography(url: string) {
  let pending = archives.get(url);
  if (!pending) archives.set(url, pending = read(url).catch((cause: unknown) => {
    archives.delete(url);
    console.debug('Map background skipped', cause);
    return undefined;
  }));
  return pending;
}

/** A layer of the map under a case: its land and water, filled over the ocean, or its lines. */
interface GeographyLayer { readonly table: Table; readonly kind: 'land' | 'water' | 'lines' }
/** The layers of `style`, filled where `ocean` asks. */
export function geographyLayers({ lines, fills }: Geography, style: MapStyle, ocean: boolean): GeographyLayer[] {
  return [
    ...(['land', 'water'] as const).flatMap(kind => ocean && style[kind] ? [{ table: fills.table(style[kind] + ':polygons'), kind }] : []),
    ...style.lines.map(name => ({ table: lines.table(name + ':lines'), kind: 'lines' as const })),
  ];
}
