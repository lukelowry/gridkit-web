import { colorStop, blendStops } from './color.js';
import { curveValue, extentOf, identityRamp, type Curve } from './network/curve.js';
import { colormaps, type Colormap, type ColormapKind, type ColormapName, type CustomColormap } from 'latkit';
import { record } from 'formats';

const ramps = colormaps();
const byName = new Map(ramps.map(entry => [entry.name, entry]));
export const paletteLabel = (map: Colormap) => typeof map === 'string' ? byName.get(map)?.label ?? map : 'Custom palette';

/** Continuous ramps in Latkit order. */
export const rampNames = ramps.filter(entry => entry.kind !== 'categorical').map(entry => entry.name) as [ColormapName, ...ColormapName[]];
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
  const colors = typeof palette === 'string' ? byName.get(palette)?.colors ?? [] : 'colors' in palette ? palette.colors : palette;
  if (typeof palette === 'object' && 'kind' in palette && palette.kind === 'categorical') {
    const bands = colors.map((entry, i) => `${typeof entry === 'string' ? entry : entry[1]} ${i * 100 / colors.length}% ${(i + 1) * 100 / colors.length}%`);
    return `linear-gradient(to right, ${bands.join(', ')})`;
  }
  return `linear-gradient(in oklab to right, ${colors.map(color => typeof color === 'string' ? color : `${color[1]} ${color[0] * 100}%`).join(', ')})`;
}
/** A ramp's colors as a palette setting takes them: five, evenly along it. */
export function paletteColors(name: ColormapName): string[] {
  const colors = byName.get(name)!.colors.map(color => typeof color === 'string' ? color : color[1]);
  return [0, 1, 2, 3, 4].map(step => colors[Math.round(step * (colors.length - 1) / 4)]!);
}

/** The palettes to choose from, those that suit first: a deviation reads best on a diverging map. A category has no ramp. */
export function palettes(deviating: boolean) {
  const kinds: readonly ColormapKind[] = deviating ? ['diverging', 'sequential', 'cyclic'] : ['sequential', 'diverging', 'cyclic'];
  return kinds.flatMap(kind => ramps.filter(entry => entry.kind === kind));
}

export function categoryNames(map: CustomColormap): string[] {
  return map.colors.map((_, index) => map.categories?.[index] ?? String(map.values?.[index] ?? index));
}

/** Keep a sampled trace's input linear. Bake its curve into Latkit's 256 ramp texels once per edit. */
const curved = new WeakMap<Curve, { map: Colormap; result: CustomColormap }>();
export function curvedPalette(map: Colormap, curve: Curve, colorHex: (css: string, alpha: boolean) => string | null): Colormap {
  if (identityRamp(curve)) return map;
  const known = curved.get(curve);
  if (known?.map === map) return known.result;
  const { colors, kind } = typeof map === 'string' ? byName.get(map)! : map;
  if (colors.length < 2 || kind === 'categorical') return map;
  const cyclic = kind === 'cyclic';
  const stops = colors.map(stop => {
    const css = typeof stop === 'string' ? stop : stop[1];
    const color = /^#(?:[\da-f]{6}|[\da-f]{8})$/i.test(css) ? css : colorHex(css, true) ?? css;
    return { at: typeof stop === 'string' ? NaN : stop[0], color, value: colorStop(color) };
  });
  // Let the renderer report an invalid CSS color on its original mark.
  if (stops.some(s => !s.value)) return map;
  // Unpositioned stops divide the space between their nearest explicit neighbors.
  if (!Number.isFinite(stops[0]!.at)) stops[0]!.at = 0;
  if (cyclic) stops.push({ ...stops[0]!, at: stops[0]!.at + 1 });
  else if (!Number.isFinite(stops.at(-1)!.at)) stops.at(-1)!.at = 1;
  for (let i = 0, j = 1; j < stops.length; j++) {
    if (!Number.isFinite(stops[j]!.at)) continue;
    const from = stops[i]!.at, step = (stops[j]!.at - from) / (j - i);
    for (let k = i + 1; k < j; k++) stops[k]!.at = from + (k - i) * step;
    i = j;
  }
  const [low, high] = extentOf(curve);
  const result: CustomColormap = { kind, colors: Array.from({ length: 256 }, (_, i) => {
    let value = curveValue(curve, low + (high - low) * i / (cyclic ? 256 : 255));
    if (cyclic && value < stops[0]!.at) value++;
    const j = stops.findIndex(s => s.at > value);
    if (j <= 0) return stops[j === 0 ? 0 : stops.length - 1]!.color;
    const a = stops[j - 1]!, b = stops[j]!, t = (value - a.at) / (b.at - a.at);
    return blendStops(a.value!, b.value!, t);
  }) };
  curved.set(curve, { map, result });
  return result;
}
