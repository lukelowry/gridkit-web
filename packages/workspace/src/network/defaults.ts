import { sampledField } from '../domain/signals.js';
import { field, type Size, type Theme } from 'latkit';
import { branch, nominalVoltage, outputIds, portsOf, record, type CaseDocument, type ElementTarget, type FieldInfo, type Position, type Space } from 'solver';
import type { Preferences } from '../preferences/definitions.js';
import { isDark, rgbOf } from '../color.js';
import { focusOf } from './controls.js';
import { tableRows } from '../domain/data.js';
import { defaultMarks, mergeTheme, representation, scaleInput, type MarkDefinition } from './marks.js';
import { resolveMappings, type NetworkLayers } from './options.js';
import { propertiesOf } from './properties.js';
import { defaultEncoding, drawnColormap } from './scales.js';
import { nodeOf } from './encoding.js';

/**
 * A network's extent, branch spacing, and height in position units: plane units or degrees of arc.
 * A drawing whose case places every bus needs no layout.
 */
export interface Drawing { readonly extent: number; readonly spacing: number; readonly height: number; readonly placed: boolean }
// Quarter steps of a doubling: a drawing's measures, and the scene sized by them, change only when it does by a fifth.
const stepped = (value: number) => 2 ** (Math.round(Math.log2(value) * 4) / 4);
// Units between the buses latkit's stress layout places, which places those the case does not.
const stressGap = 40;

/**
 * The network drawing of `document`'s buses where `space` places them: its larger side, and the median length of up to
 * 512 of its branches, or without any the room a bus has. A case placing fewer than two is laid out by latkit. It reads every
 * bus, so the case's worker measures it once, into its summary.
 */
export function drawingOf(document: CaseDocument, space: 'network' | 'geographic'): Drawing {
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
  const branches = tableRows(document, branch.target.class);
  const every = Math.max(1, Math.floor(branches.length / 512)), lengths: number[] = [];
  for (let index = 0; index < branches.length; index += every) {
    const row = branches[index]!, [a, b] = branch.ports.map(port => {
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
  readonly geographic: boolean;
  readonly drawing: Readonly<Record<'network' | 'geographic', Drawing>>;
  fields(target: ElementTarget): readonly FieldInfo[];
}

export function resolveNetwork({ source, preferences: v, theme = networkTheme(v), layers }: {
  source: MappingSource; preferences: Preferences; theme?: SceneTheme; layers: NetworkLayers;
}) {
  const defaults = defaultMarks();
  const resolved = resolveMappings(defaults, layers, source.fields, !!source.simulation);
  const space = resolved.space ?? (source.geographic ? 'earth' : 'plane');
  const drawing = source.drawing[earthSpace(space) ? 'geographic' : 'network'];
  theme = mergeTheme(theme, resolved.theme);
  // Comets keep the ground a view's own theme sets, unless a comet color is chosen.
  if (!v.flowColor && record(resolved.theme.flow)?.color === undefined && theme.background !== undefined)
    theme = { ...theme, flow: { ...theme.flow, color: theme.background } };
  const position = positionOf(earthSpace(space) ? 'geographic' : 'network');
  const { radius, width } = fittedSizes(drawing, theme, v.networkMinRadius);
  const background = String(theme.background), dark = rgbOf(background) ? isDark(background) : theme.base === 'dark';
  const byId = new Map(defaults.map(mark => [mark.id, mark]));
  const levels = source.fields({ collection: 'buses' }).some(({ id, kind }) => id === nominalVoltage && kind === 'number');
  /** On the case, a selected partition supplies the bus colors. A recording still starts on voltage magnitude.
   * Both are ordinary mappings. Voltage level keeps the higher lines above the lower ones in either view. */
  function busDefaults(mark: MarkDefinition): Record<string, unknown> {
    if (mark.target.collection !== 'buses') return {};
    const fields = source.fields(mark.target);
    const kv = fields.find(info => info.id === nominalVoltage && info.kind === 'number');
    const signal = (source.simulation && fields.find(info => info.id === sampledField(outputIds.voltage) && info.kind === 'number'))
      || fields.find(info => info.id === 'partition.name' && info.categories?.length) || kv;
    if (!signal) return {};
    const property = propertiesOf(mark).find(property => property.path === 'color')!;
    const color = nodeOf(defaultEncoding(property, signal, v.changeColor));
    return { color, ...kv && { priority: '$' + nominalVoltage } };
  }
  /** A branch draws by its higher end's level, as its buses do: the backbone over what it feeds. */
  function level(mark: MarkDefinition): Record<string, unknown> {
    const ends = representation(mark.target)?.edges?.ends;
    if (!ends || !levels) return {};
    const [from, to] = ends.map(end => field(nominalVoltage).of(end));
    return { priority: from!.max(to!).toJSON() };
  }
  // The default branch visibility follows a partition filter on buses. Its own mapping still wins.
  const filter = resolved.marks.find(mark => mark.id === 'buses')?.options.visible;
  const visibility = scaleInput(filter)?.field.startsWith('partition.') ? { visible: filter } : {};
  /** The defaults under every layer's options, with their colors as drawn. */
  function fill(mark: MarkDefinition) {
    const base = byId.get(mark.id);
    const options = !base || base.kind !== mark.kind || base.target.collection !== mark.target.collection
      || (base.target.class !== undefined && base.target.class !== mark.target.class) ? mark.options
      : mark.kind === 'vertices' ? { position, marker: 'ellipse', ...radius ? { radius } : {}, ...busDefaults(mark), label: null, ...mark.options }
      : { label: null, dash: false, ...width ? { width } : {}, ...level(mark), ...visibility, ...mark.options };
    const color = record(options.color);
    const drawn = { ...mark, options: color && 'colormap' in color ? { ...options, color: { ...color, colormap: drawnColormap(color.colormap, v, dark) } } : options } as MarkDefinition;
    return { ...drawn, mappingColor: options.color };
  }
  const inherited = resolved.inherited.map(fill);
  const marks = resolved.marks.map((mark, index) => mark === resolved.inherited[index] ? inherited[index]! : fill(mark));
  return { ...resolved, marks, inherited, space, theme, drawing, dark };
}
