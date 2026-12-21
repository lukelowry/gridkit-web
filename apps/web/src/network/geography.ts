import { Tiles } from 'latkit';
import { renderSignal, type GeographyLayer, type RendererSettings } from 'workspace';

type MapStyle = NonNullable<RendererSettings['geography']>[string];
const earth = {
  url: new URL('./natural-earth-50m.pmtiles', import.meta.url).href,
  land: 'land', water: 'lakes', attribution: 'Made with Natural Earth',
};
const countries = ['coastline', 'country_boundaries'];
const styles = {
  countries: { ...earth, label: 'Countries', lines: countries },
  states: { ...earth, label: 'States and provinces', lines: [...countries, 'state_province_boundaries'] },
  coastlines: { ...earth, label: 'Coastlines', lines: ['coastline'] },
  water: { ...earth, label: 'Rivers and lakes', lines: ['coastline', 'rivers', 'lake_shores'] },
};

export function geographyOptions(site: RendererSettings, key: string) {
  const views: Record<string, MapStyle> = { ...styles, ...site.geography };
  const choices = [{ key: 'none', label: 'None' }, ...Object.entries(views).map(([key, { label }]) => ({ key, label }))];
  const selected = choices.find(item => item.key === key) ?? choices.find(item => item.key === 'states')!;
  return { choices, selected, style: views[selected.key] };
}

const archives = new Map<string, Promise<Tiles | undefined>>();
const loaded = new Map<string, Tiles>();
/** The archive at `url`, once it has loaded. */
export const geography = (url: string) => loaded.get(url);

// Only attach complete archives. Tile reads never wait on the network.
async function read(url: string) {
  const signal = renderSignal();
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  const file = await response.blob();
  const tiles = new Tiles('geography', url, {
    fetch: async (_, range) => range ? file.slice(...range) : file,
  });
  await tiles.describe({ signal });
  loaded.set(url, tiles);
  return tiles;
}

export function loadGeography(url: string) {
  let pending = archives.get(url);
  if (!pending) {
    pending = read(url).catch(error => {
      archives.delete(url);
      console.debug('Map background skipped', error);
      return undefined;
    });
    archives.set(url, pending);
  }
  return pending;
}

export function geographyLayers(data: string, style: MapStyle, fills: boolean) {
  const layers: GeographyLayer[] = [];
  // Even an invisible area costs GPU time. Only submit the layers the view will draw.
  if (fills) {
    for (const kind of ['land', 'water'] as const) {
      if (style[kind]) layers.push({ table: [data, style[kind] + ':polygons'], kind });
    }
  }
  for (const name of style.lines) layers.push({ table: [data, name + ':lines'], kind: 'lines' });
  return layers;
}
