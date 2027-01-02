import { colormapCss, colormaps, type Colormap, type ColormapKind, type ColormapName, type CustomColormap } from 'latkit';
import { blendStops, categoryColor, colorStop } from 'renderer';
import { colorHex } from 'ui';
import * as z from 'zod';
import { curveValue, extentOf, identityRamp, type Curve } from './curve.js';

const ramps = colormaps();
const byName = new Map(ramps.map(entry => [entry.name, entry]));
/** Continuous ramps in latkit's order. */
const rampNames = ramps.filter(entry => entry.kind !== 'categorical').map(entry => entry.name) as [ColormapName, ...ColormapName[]];

/** What a mapping colors by: a colormap of its own, or one that every mapping shares and the settings or the ground choose. */
export type Palette = Colormap | SharedPalette;
type SharedPalette = 'sequential' | 'diverging' | 'voltage';
/** A palette as it is kept. */
export const paletteSchema: z.ZodType<Palette> = z.union([
  z.enum(['sequential', 'diverging', 'voltage']),
  z.enum(ramps.map(({ name }) => name) as [ColormapName, ...ColormapName[]]),
  z.object({
    kind: z.enum(['sequential', 'diverging', 'cyclic', 'categorical']), colors: z.array(z.union([z.string(), z.tuple([z.number(), z.string()])])),
    values: z.array(z.union([z.number(), z.string()])).exactOptional(), categories: z.array(z.string()).exactOptional(),
  }),
]);
/** A palette setting: one of latkit's ramps, or 2 to 9 colors from low to high. */
export type PaletteSetting = ColormapName | readonly string[];
/** What shared palettes are drawn in, and the ground their colors are fitted to. */
export interface Look {
  readonly sequential: PaletteSetting;
  readonly diverging: PaletteSetting;
  readonly dark: boolean;
  readonly background: string;
  readonly contrast: number;
}

/** A setting that holds a palette. */
export const paletteSetting = <const Section extends string>(section: Section, group: string, label: string, initial: ColormapName) => ({
  section, group, label, kind: 'palette' as const, options: rampNames, initial: initial as PaletteSetting,
  schema: z.union([z.enum(rampNames), z.array(z.string().regex(/^#[\da-f]{6}$/i)).min(2).max(9)]) as z.ZodType<PaletteSetting>,
});

/** The case's voltage levels, low to high, in colors for each ground. */
const voltages = {
  dark: ['#7e8ea2', '#56b4e1', '#56d4d5', '#fec348', '#fb9d62', '#fdedc9'],
  light: ['#5c6777', '#185e9c', '#076f70', '#915c08', '#ae390c', '#860f27'],
};
function voltageSteps(dark: boolean): CustomColormap {
  const colors = voltages[dark ? 'dark' : 'light'];
  return { kind: 'sequential', colors: colors.flatMap((color, i): [number, string][] => [[i / colors.length, color], [(i + 1) / colors.length, color]]) };
}
/** The colormap `palette` draws in. */
export function drawn(palette: Palette, look: Pick<Look, 'sequential' | 'diverging' | 'dark'>): Colormap {
  if (palette === 'voltage') return voltageSteps(look.dark);
  if (palette !== 'sequential' && palette !== 'diverging') return palette;
  const setting = look[palette];
  return typeof setting === 'string' ? setting as ColormapName : { kind: palette, colors: [...setting] };
}
/** `palette` as a CSS gradient, in the colors a view draws it. */
export const paletteCss = (palette: Palette, look: Look, direction = 'to right') =>
  colormapCss(drawn(palette, look), { background: look.background, contrast: look.contrast, direction });
/** A palette setting or a colormap as a CSS gradient, blended in OKLab as latkit blends it; it needs none of latkit's WebAssembly. */
export function rampCss(palette: PaletteSetting | Colormap) {
  const { kind, colors } = typeof palette === 'string' ? byName.get(palette as ColormapName)! : 'colors' in palette ? palette : { kind: null, colors: palette };
  const stops = colors.map((color, i) => typeof color !== 'string' ? `${color[1]} ${color[0] * 100}%`
    : kind === 'categorical' ? `${color} ${i / colors.length * 100}% ${(i + 1) / colors.length * 100}%` : color);
  return `linear-gradient(in oklab to right, ${stops.join(', ')})`;
}

const shared: Readonly<Record<SharedPalette, string>> = { sequential: 'Sequential palette', diverging: 'Diverging palette', voltage: 'Voltage levels' };
export const paletteLabel = (palette: Palette) => typeof palette !== 'string' ? 'Custom palette'
  : shared[palette as SharedPalette] ?? byName.get(palette as ColormapName)?.label ?? palette;
/** A ramp's colors as a palette setting takes them: five, evenly along it. */
export function paletteColors(name: ColormapName): string[] {
  const colors = byName.get(name)!.colors.map(color => typeof color === 'string' ? color : color[1]);
  return [0, 1, 2, 3, 4].map(step => colors[Math.round(step * (colors.length - 1) / 4)]!);
}
/** The ramps to choose from, those that suit first: a deviation reads best on a diverging map. A category has no ramp. */
export function palettes(deviating: boolean) {
  const kinds: readonly ColormapKind[] = deviating ? ['diverging', 'sequential', 'cyclic'] : ['sequential', 'diverging', 'cyclic'];
  return kinds.flatMap(kind => ramps.filter(entry => entry.kind === kind));
}
/** The sets of colors for telling series apart. */
export const categoricalPalettes = ramps.filter(entry => entry.kind === 'categorical');
/** Whether `palette` gives each value a color of its own, rather than a place along a ramp. */
export const categorical = (palette: Palette) =>
  (typeof palette === 'string' ? byName.get(palette as ColormapName)?.kind : palette.kind) === 'categorical';

const colors = ['#0072b2', '#e69f00', '#009e73', '#cc79a7', '#d55e00', '#56b4e9', '#785da7', '#737373'];
/** The color of each category in turn. The first few hundred are all different. */
const categoryAt = (index: number) => colors[index] ?? categoryColor(index);
/** A color for each of `values`. */
export const categoryMap = (values: readonly (string | number)[]): CustomColormap =>
  ({ kind: 'categorical', values: [...values], categories: values.map(String), colors: values.map((_, i) => categoryAt(i)) });
/** A color for one more category: the first that none of `map` has. */
export function nextCategory({ colors }: CustomColormap) {
  const taken = new Set(colors.map(color => String(color).toLowerCase()));
  let index = 0;
  while (taken.has(categoryAt(index))) index++;
  return categoryAt(index);
}
export const categoryNames = (map: CustomColormap) => map.colors.map((_, index) => map.categories?.[index] ?? String(map.values?.[index] ?? index));

const curved = new WeakMap<Curve, { map: Colormap; result: CustomColormap }>();
/** `map` through `curve`, in latkit's 256 ramp texels: a trace of many samples then reads its value unchanged. */
export function curvedPalette(map: Colormap, curve: Curve): Colormap {
  if (identityRamp(curve)) return map;
  const known = curved.get(curve);
  if (known?.map === map) return known.result;
  const { colors, kind } = typeof map === 'string' ? byName.get(map)! : map;
  if (colors.length < 2 || kind === 'categorical') return map;
  const cyclic = kind === 'cyclic';
  const stops = colors.map(stop => {
    const css = typeof stop === 'string' ? stop : stop[1];
    const color = colorHex(css, true) ?? css;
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
