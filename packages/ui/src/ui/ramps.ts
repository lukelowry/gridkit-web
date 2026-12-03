import { colormaps, type Colormap, type ColormapCssOptions, type ColormapKind, type CustomColormap } from 'latkit';

const catalog = colormaps();
export const paletteLabel = (map: Colormap) => typeof map === 'string' ? catalog.find(entry => entry.name === map)?.label ?? map : 'Custom palette';
const paletteKind = (map: Colormap) => typeof map === 'string' ? catalog.find(entry => entry.name === map)?.kind : map.kind;
export const diverges = (map: Colormap) => paletteKind(map) === 'diverging';

/** The palettes to choose from, those that suit first: a deviation reads best on a diverging map. A category has no ramp. */
export function palettes(deviating: boolean) {
  const kinds: readonly ColormapKind[] = deviating ? ['diverging', 'sequential', 'cyclic'] : ['sequential', 'diverging', 'cyclic'];
  return kinds.flatMap(kind => catalog.filter(entry => entry.kind === kind));
}

/** What a mark's color means while results play, and the background and contrast its view draws the colors at. */
export interface ColorScale { readonly name: string; readonly map: Colormap; readonly domain: [number, number] | null; readonly signed: boolean; readonly fit: ColormapCssOptions }
export function categoryNames(map: CustomColormap): string[] {
  return map.colors.map((_, index) => map.categories?.[index] ?? String(map.values?.[index] ?? index));
}
/** The values a scale names along its ramp, at their places: a diverging map's middle too. */
export function scaleTicks(map: Colormap, domain: [number, number] | null, signed: boolean) {
  if (typeof map === 'object' && map.kind === 'categorical') {
    const names = categoryNames(map);
    return names.map((text, i) => ({ at: (i + 0.5) / names.length, text }));
  }
  if (!domain) return [{ at: 0, text: 'Least' }, { at: 1, text: 'Most' }];
  const [low, high] = domain, text = (value: number) => {
    const rounded = Number(value.toPrecision(3));
    return `${signed && rounded > 0 ? '+' : ''}${rounded}`;
  };
  return [{ at: 0, text: text(low) }, ...diverges(map) ? [{ at: 0.5, text: text((low + high) / 2) }] : [], { at: 1, text: text(high) }];
}
