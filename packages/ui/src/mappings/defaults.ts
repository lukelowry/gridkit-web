import { queries } from '../app/case-queries.js';
import { sampledName } from '../domain/signals.js';
import { field, type CustomColormap, type Size, type Theme } from 'latkit';
import { portsOf, record, type CaseDocument, type ElementTarget, type FieldInfo, type Position, type Space } from '@gridkit/library';
import type { Preferences } from '../preferences/definitions.js';
import { isDark, rgbOf } from '../ui/color.js';
import { focusOf } from '../ui/latkit.js';
import { defaultMarks, mergeTheme, representation, type MarkDefinition } from '../domain/views.js';
import { resolveMappings, type NetworkLayers } from './resolve.js';
import { categoryMap, propertiesOf, type MappedProperty } from './mappings.js';
import { untrack } from 'svelte';
import { defaultBand, deviates, flowReach, flowSign, outputMeasure, readings } from '../domain/measure.js';
import { nodeOf, type Domain } from './encoding.js';
import { colormapOf, themeKind } from '../ui/ramps.js';

/**
 * The palette of voltage levels, cool to hot: below 100 kV, 115–161, 230, 345, 500, and 765 kV. A level starts at each of
 * `voltageLevels`' kV, and each color keeps 4.5:1 on its ground; the scene picks the set for the view's background.
 */
export const voltageDomain = [60, 800] as const;
const voltageLevels = [100, 200, 300, 450, 700];
const voltageColors = {
  dark: ['#7e8ea2', '#56b4e1', '#56d4d5', '#fec348', '#fb9d62', '#fdedc9'],
  light: ['#5c6777', '#185e9c', '#076f70', '#915c08', '#ae390c', '#860f27'],
};
/** The voltage palette for a dark or a light ground, a band of one color per level across `voltageDomain`. */
export function voltagePalette(dark: boolean): CustomColormap {
  const [low, high] = voltageDomain, place = (kv: number) => (kv - low) / (high - low);
  const edges = [0, ...voltageLevels.map(place), 1];
  return { kind: 'sequential', colors: voltageColors[dark ? 'dark' : 'light'].flatMap((color, level): [number, string][] =>
    [[edges[level]!, color], [edges[level + 1]!, color]]) };
}

const voltages = [voltagePalette(false), voltagePalette(true)].map(map => JSON.stringify(map));
/** Whether `map` is the voltage levels' palette, for either ground. A mapping keeps it in its light colors; each ground draws its own. */
export const isVoltage = (map: unknown) => voltages.includes(JSON.stringify(map));

/** The colormap `map` draws in: voltage levels in the colors for its ground, and a kind alone in the network's palette of it. */
export function drawnColormap(map: unknown, palettes: Pick<Preferences, 'sequentialPalette' | 'divergingPalette'>, dark: boolean) {
  if (isVoltage(map)) return voltagePalette(dark);
  const kind = themeKind(map);
  return kind ? colormapOf(kind === 'sequential' ? palettes.sequentialPalette : palettes.divergingPalette, kind) : map;
}

/**
 * Whether `property` reads how far `id` goes either way unless told otherwise: a size reads a deviation so, as wide for a fall as
 * for a rise, and a color does where changes color by magnitude; a height keeps its sign, and comets their way.
 */
export const magnitudeOf = ({ path, control }: Pick<MappedProperty, 'path' | 'control'>, id: string, changeColor: Preferences['changeColor']) =>
  deviates(outputMeasure(id)) && (control === 'number' && path !== 'elevation' || control === 'color' && changeColor === 'magnitude');

/**
 * The values `property` spans of `field`: a deviation its band, out from none for a `magnitude`; comets a branch's power as far
 * as it reaches either way; a GridKit output its own domain or height; anything else a run records every value it does, and
 * anything a case holds the values shown.
 */
function domainOf(property: string, field: string, magnitude: boolean): Domain {
  const measure = outputMeasure(field);
  if (deviates(measure)) {
    const band = defaultBand(measure);
    return [magnitude ? 0 : -band, band];
  }
  const reach = property === 'flow' ? flowReach(measure) : undefined;
  if (reach !== undefined) return [-reach, reach];
  const known = readings[measure.output];
  return (property === 'elevation' ? known?.height : known?.domain) ?? (sampledName(field) !== null ? 'all' : 'shown');
}

/**
 * How `property` reads `signal`, or how far it goes either way as a `magnitude`: what choosing it in Mappings sets, what Scales
 * resets it to, and what a network reads by default. A GridKit output reads over its own domain and a deviation across its band,
 * whether a state holds it or a run records it; a voltage level through the levels' palette; a text a color for each of its
 * categories. Colors read through the network's palettes, a deviation its diverging one and a magnitude its sequential one.
 * Comets follow what an output measures from a branch's from bus to its to bus.
 */
export function reading({ path, control, range }: Pick<MappedProperty, 'path' | 'control' | 'range'>,
  signal: Pick<FieldInfo, 'id' | 'kind' | 'categories'>, magnitude: boolean): unknown {
  const value = '$' + signal.id, measure = outputMeasure(signal.id), known = readings[measure.output];
  const reads = { field: signal.id, magnitude, domain: domainOf(path, signal.id, magnitude), center: null };
  switch (control) {
    case 'label': case 'direct': return value;
    case 'speed': return nodeOf({ kind: 'scale', ...reads, scale: flowSign(measure.output) < 0 ? [range[1], range[0]] : range });
    case 'number': return nodeOf({ kind: 'scale', ...reads, scale: range });
    case 'color': {
      if (signal.kind === 'text') return { colormap: categoryMap(signal.categories ?? []), value };
      if (signal.id === 'params.kv' && !magnitude) return { colormap: voltagePalette(false), value, domain: [...voltageDomain] };
      const map = magnitude ? 'sequential' : deviates(measure) ? 'diverging' : known?.map ?? 'sequential';
      return nodeOf({ kind: 'colormap', ...reads, colormap: map === 'sequential' || map === 'diverging' ? { kind: map } : map });
    }
  }
}

/**
 * A network's extent, branch spacing, and height in position units: plane units or degrees of arc.
 * A drawing whose case places every bus needs no layout.
 */
export interface Drawing { readonly extent: number; readonly spacing: number; readonly height: number; readonly placed: boolean }
// Quarter steps of a doubling: a drawing's measures, and the scene sized by them, change only when it does by a fifth.
const stepped = (value: number) => 2 ** (Math.round(Math.log2(value) * 4) / 4);
// Units between the buses latkit's stress layout places, which places those the case does not.
const stressGap = 40;

// Each imported document has fixed bus placement and connections.
const drawings = new WeakMap<CaseDocument, Map<string, Drawing>>();
/**
 * The network drawing of `document`'s buses where `space` places them: its larger side, and the median length of up to
 * 512 of its branches, or without any the room a bus has. A case placing fewer than two is laid out by latkit.
 */
export function drawingOf(document: CaseDocument, space: 'network' | 'geographic'): Drawing {
  const kept = queries.get(document)?.summary.drawing[space] ?? drawings.get(document)?.get(space);
  if (kept) return kept;
  // Read every row only once per document and space.
  const drawing = untrack(() => measure(document, space));
  (drawings.get(document) ?? drawings.set(document, new Map()).get(document)!).set(space, drawing);
  return drawing;
}
function measure(document: CaseDocument, space: 'network' | 'geographic'): Drawing {
  const places = new Map<string, Position>(), buses = document.rows('buses');
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const row of buses) {
    const at = row.placement[space];
    if (!at) continue;
    places.set(row.ref.id, at);
    [x0, y0, x1, y1] = [Math.min(x0, at[0]), Math.min(y0, at[1]), Math.max(x1, at[0]), Math.max(y1, at[1])];
  }
  const placed = places.size === buses.length;
  // A lone positioned bus has no branch spacing or elevation range; draw its marker in pixels.
  if (placed && places.size === 1) return { extent: 0, spacing: 0, height: 0, placed };
  const sized = (extent: number, spacing: number): Drawing => {
    extent = stepped(extent);
    return { extent, spacing: stepped(spacing), height: extent * 0.15, placed };
  };
  if (places.size < 2) return sized(stressGap * Math.sqrt(Math.max(buses.length, 1)), stressGap);
  const branches = document.rows('devices').filter(row => row.value.class === 'Branch');
  const every = Math.max(1, Math.floor(branches.length / 512)), lengths: number[] = [];
  for (let index = 0; index < branches.length; index += every) {
    const row = branches[index]!, [a, b] = ['bus1', 'bus2'].map(port => {
      const bus = portsOf(row)[port];
      return typeof bus === 'object' ? places.get(bus.id) : undefined;
    });
    const length = a && b ? Math.hypot(b[0] - a[0], b[1] - a[1]) : 0;
    if (length > 0) lengths.push(length);
  }
  lengths.sort((p, q) => p - q);
  const extent = Math.max(x1 - x0, y1 - y0);
  return sized(extent, lengths[lengths.length >> 1] ?? extent / Math.sqrt(places.size));
}
/**
 * A network's marker radius and stroke width: in the drawing's lengths, so zoomed out markers shrink to stay a quarter
 * of a branch apart, and strokes with them, down to `least` (or a third of the stroke); never past the theme's.
 */
export function fittedSizes(drawing: Drawing | undefined, theme: SceneTheme, least: number): { radius?: Size; width?: Size } {
  const radius = theme.vertex?.radius ?? 5, width = theme.edge?.width ?? 1.5;
  if (!drawing?.spacing) return {};
  return {
    radius: { units: drawing.spacing / 4, atLeast: Math.min(least, radius), atMost: radius },
    width: { units: drawing.spacing * 3 / 40, atLeast: width / 3, atMost: width },
  };
}

/** The page's tokens a network draws in, by what each colors. */
export const paletteTokens = {
  background: '--color-bg', vertex: '--color-primary-text', line: '--color-graph-line', text: '--color-text-1', grid: '--color-graph-grid',
  surface: '--color-surface-2', water: '--color-graph-water', hover: '--color-graph-hover', selected: '--color-graph-selection',
} as const;
/** Theme colors as CSS; the views normalize them for contrast calculations, and the mapping settings name them as tokens. */
export type Palette = Record<keyof typeof paletteTokens, string>;
const tokens = Object.fromEntries(Object.entries(paletteTokens).map(([role, token]) => [role, `var(${token})`])) as Palette;
export type SceneTheme = Exclude<Theme, string>;

/**
 * Shared UI tokens translated into the network's rendering theme. Comets take the ground's color: every stroke they run along is
 * fitted to read on that ground, so each comet reads on its stroke at the stroke's own contrast, in every theme and on a custom
 * background.
 */
export function networkTheme(v: Preferences, palette: Palette = tokens, base: 'light' | 'dark' = 'light'): SceneTheme {
  const background = v.networkBackground || palette.background;
  return {
    base, background, contrast: v.networkContrast,
    vertex: { color: palette.vertex, radius: 5, corner: v.blockCorner },
    edge: { color: null, width: 1.5, halo: v.edgeHalo, parallel: v.parallelBranches === 'overlap' ? null : { gap: v.parallelGap, converge: v.parallelBranches } },
    flow: { color: v.flowColor || background, spacing: v.flowSpacing, length: v.flowLength, width: v.flowWidth },
    line: { color: v.networkMapColor || palette.line, halo: v.lineHalo }, missing: '#808080', grid: { color: v.networkGridColor || palette.grid, spacing: v.networkGridSpacing },
    text: { color: v.networkTextColor || palette.text,
      font: `${v.networkFont || 'IBM Plex Sans'}, system-ui, sans-serif`, size: v.networkFontSize,
      halo: v.networkLabelHalo },
    focus: focusOf(v, palette),
    earth: { ground: v.networkLandColor || palette.surface }, dash: v.dashPeriod,
  };
}
/** The ocean under a map, where it fills its land over it: the color chosen, else the palette's water. */
export const oceanOf = (v: Preferences, palette: Palette = tokens) => v.networkOceanColor || palette.water;
/** Whether `space` places positions on the earth, as a map or a globe. */
export const earthSpace = (space: unknown) => space === 'earth' || record(space)?.earth !== undefined;
/** The native position fields for a coordinate space. */
export const positionOf = (space: Space): [string, string] => space === 'geographic'
  ? ['$placement.geographic.longitude', '$placement.geographic.latitude'] : ['$placement.network.x', '$placement.network.y'];
export interface MappingSource {
  readonly simulation?: boolean;
  readonly document: CaseDocument;
  readonly geographic: boolean;
  fields(target: ElementTarget): readonly FieldInfo[];
}

export function resolveNetwork({ source, preferences: v, theme = networkTheme(v), layers }: {
  source: MappingSource; preferences: Preferences; theme?: SceneTheme; layers: NetworkLayers;
}) {
  const catalog = defaultMarks();
  const resolved = resolveMappings(catalog, layers, source.fields, !!source.simulation);
  const space = resolved.space ?? (source.geographic ? 'earth' : 'plane');
  const drawing = drawingOf(source.document, earthSpace(space) ? 'geographic' : 'network');
  theme = mergeTheme(theme, resolved.theme);
  // Comets keep the ground a view's own theme sets, unless a comet color is chosen.
  if (!v.flowColor && record(resolved.theme.flow)?.color === undefined && theme.background !== undefined)
    theme = { ...theme, flow: { ...theme.flow, color: theme.background } };
  const position = positionOf(earthSpace(space) ? 'geographic' : 'network');
  const { radius, width } = fittedSizes(drawing, theme, v.networkMinRadius);
  const background = String(theme.background), dark = rgbOf(background) ? isDark(background) : theme.base === 'dark';
  const byId = new Map(catalog.map(mark => [mark.id, mark]));
  const levels = source.fields({ collection: 'buses' }).some(({ id, kind }) => id === 'params.kv' && kind === 'number');
  /**
   * Network buses read their voltage, as choosing it reads it: while results play its magnitude, sagging below 1 p.u. and rising
   * above, else its level. The network lies flat, where priority alone decides what draws on top, so the higher kV does; a
   * transformer would otherwise stand on end between its levels.
   */
  function voltage(mark: MarkDefinition): Record<string, unknown> {
    const has = (id: string) => mark.target.collection === 'buses' && source.fields(mark.target).some(info => info.id === id && info.kind === 'number');
    const kv = has('params.kv'), signal = source.simulation && has('mon.Vm') ? 'mon.Vm' : kv ? 'params.kv' : null;
    if (!signal) return {};
    const property = propertiesOf(mark).find(property => property.path === 'color')!;
    const color = reading(property, { id: signal, kind: 'number' }, magnitudeOf(property, signal, v.changeColor));
    return { color, ...kv && { priority: '$params.kv' } };
  }
  /** A branch draws by its higher end's level, as its buses do: the backbone over what it feeds. */
  function level(mark: MarkDefinition): Record<string, unknown> {
    const ends = representation(mark.target)?.edges?.ends;
    if (!ends || !levels) return {};
    const [from, to] = ends.map(end => field('params.kv').of(end));
    return { priority: from!.max(to!).toJSON() };
  }
  /** The defaults under every layer's options, with their colors as drawn. */
  function fill(mark: MarkDefinition) {
    const base = byId.get(mark.id);
    const options = !base || base.kind !== mark.kind || base.target.collection !== mark.target.collection
      || (base.target.class !== undefined && base.target.class !== mark.target.class) ? mark.options
      : mark.kind === 'vertices' ? { position, marker: 'ellipse', ...radius ? { radius } : {}, ...voltage(mark), label: null, ...mark.options }
      : { label: null, dash: false, ...width ? { width } : {}, ...level(mark), ...mark.options };
    const color = record(options.color);
    const drawn = { ...mark, options: color && 'colormap' in color ? { ...options, color: { ...color, colormap: drawnColormap(color.colormap, v, dark) } } : options } as MarkDefinition;
    return { ...drawn, mappingColor: options.color };
  }
  return { ...resolved, marks: resolved.marks.map(fill), inherited: resolved.inherited.map(fill), space, theme, drawing };
}
