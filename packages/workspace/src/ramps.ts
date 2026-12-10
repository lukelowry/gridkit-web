import { colormaps, type Colormap, type ColormapCssOptions, type ColormapKind, type ColormapName, type CustomColormap } from 'latkit';
import { record } from '@gridkit/library';

const catalog = colormaps();
export const paletteLabel = (map: Colormap) => typeof map === 'string' ? catalog.find(entry => entry.name === map)?.label ?? map : 'Custom palette';
const paletteKind = (map: Colormap | ThemeColormap) => typeof map === 'string' ? catalog.find(entry => entry.name === map)?.kind : map.kind;
export const diverges = (map: Colormap | ThemeColormap) => paletteKind(map) === 'diverging';

/** latkit's ramps, in its catalog's order: every colormap but its categories. */
export const rampNames = catalog.filter(entry => entry.kind !== 'categorical').map(entry => entry.name) as [ColormapName, ...ColormapName[]];
/** A palette setting: one of latkit's ramps, or colors low to high. */
export type PaletteSetting = ColormapName | readonly string[];
/** A colormap that names only its kind, `{ kind: 'diverging' }`: the network's palette of that kind draws it. */
export interface ThemeColormap { readonly kind: 'sequential' | 'diverging' }
export function themeKind(map: unknown): ThemeColormap['kind'] | undefined {
  const own = record(map);
  return own && Object.keys(own).length === 1 && (own.kind === 'sequential' || own.kind === 'diverging') ? own.kind : undefined;
}
/** The colormap a palette setting draws a map of `kind` in. */
export const colormapOf = (palette: PaletteSetting, kind: ColormapKind): Colormap => typeof palette === 'string' ? palette as ColormapName : { kind, colors: [...palette] };
/** A palette setting's colors as a CSS gradient, blended in OKLab as latkit blends them; it needs none of latkit's WebAssembly. */
export function paletteCss(palette: PaletteSetting | CustomColormap): string {
  const colors = typeof palette === 'string' ? catalog.find(entry => entry.name === palette)?.colors ?? [] : 'colors' in palette ? palette.colors : palette;
  if (typeof palette === 'object' && 'kind' in palette && palette.kind === 'categorical') {
    const bands = colors.map((entry, i) => `${typeof entry === 'string' ? entry : entry[1]} ${i * 100 / colors.length}% ${(i + 1) * 100 / colors.length}%`);
    return `linear-gradient(to right, ${bands.join(', ')})`;
  }
  return `linear-gradient(in oklab to right, ${colors.map(color => typeof color === 'string' ? color : `${color[1]} ${color[0] * 100}%`).join(', ')})`;
}
/** A ramp's colors as a palette setting takes them: five, evenly along it. */
export function paletteColors(name: ColormapName): string[] {
  const colors = catalog.find(entry => entry.name === name)!.colors.map(color => typeof color === 'string' ? color : color[1]);
  return [0, 1, 2, 3, 4].map(step => colors[Math.round(step * (colors.length - 1) / 4)]!);
}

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
