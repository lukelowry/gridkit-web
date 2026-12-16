import type { ErrorMeasure } from '../results/compare.js';
import { outputIds } from 'solver';
import { colormaps } from 'latkit';
import type { Axis, Colormap, Controls, Data, Follow, Glow, Interpolation, Theme, Tiles } from 'latkit';
import { quantityKey, type Quantity } from '../simulation/channels.js';
import { derivedOutput, derivedOutputs } from '../domain/derived.js';
import { measureUnit, type Basis } from '../domain/measure.js';
import type { TimeRange } from 'solver';

/** What a group's row records of its series, frame by frame. */
export const bandFields = ['least', 'greatest', 'mean'] as const;
export const traceDisplays = ['auto', 'lines', 'range'] as const;
/** How a quantity's series group into bands: all of its scope together, or each class. */
export const groupings = ['all', 'class'] as const;
export type Grouping = typeof groupings[number];

/** The table of the run's recording that holds `quantity`'s groups by `by`, a row each. */
export const groupTable = (key: string, by: Grouping) => `${key}/${by}`;

const groupLabel = (quantity: Quantity, by: Grouping, type: string | undefined) => by === 'class' && type ? type : quantity.scope;
const groupId = (by: Grouping, label: string) => JSON.stringify([by, label]);

/** Latkit needs row IDs up front. Frequencies group just like their angles, without building their channel lists. */
export function* groupTables(quantities: readonly Quantity[]) {
  for (const q of quantities) {
    if (q.channels[0]?.element.collection === 'buses' && derivedOutputs.some(d => d.output === q.output)) continue;
    const keys = [q.key];
    if (q.output === outputIds.angle && q.channels[0]?.element.collection === 'buses')
      for (const d of derivedOutputs) keys.push(quantityKey('buses', d.output, d.unit));
    const classes = new Set<string>();
    for (const channel of q.channels) classes.add(groupLabel(q, 'class', channel.class));
    for (const by of groupings) {
      const ids = Array.from(by === 'all' ? [q.scope] : classes, label => groupId(by, label));
      for (const key of keys) yield { table: groupTable(key, by), ids };
    }
  }
}
/**
 * The field of a group's table that holds `part` of its series as `basis` reads them from `reference`: `least`, `greatest` and
 * `mean`; of a change `mean~change`, and from a time `mean~change@2.5`.
 */
export const bandField = (part: typeof bandFields[number], basis: Basis, reference: number | null) =>
  basis === 'value' ? part : `${part}~${basis}${reference === null ? '' : `@${reference}`}`;
/** `quantity`'s series grouped by `by`. */
export function groupsOf(quantity: Quantity, by: Grouping): PlotGroup[] {
  const groups = new Map<string, { id: string; label: string; columns: string[] }>();
  for (const channel of quantity.channels) {
    const label = groupLabel(quantity, by, channel.class);
    let group = groups.get(label);
    if (!group) groups.set(label, group = { id: groupId(by, label), label, columns: [] });
    group.columns.push(channel.column);
  }
  return [...groups.values()];
}

export const traceColors = { series: 'Series', x: 'X', value: 'Y', time: 'Time' } as const;

/** How the monitor draws. A site may set the rest of each axis; its grid lines follow `grid`, and it has no title. */
export interface MonitorOptions {
  follow: Follow | null;
  windowSeconds: number;
  ahead: boolean;
  width: number;
  interpolation: Interpolation;
  /** Automatic groups dense time series into their range and mean. */
  display: typeof traceDisplays[number];
  /** Fill individual absolute-value traces to zero. */
  fillToZero: boolean;
  groupBy: Grouping;
  colorBy: keyof typeof traceColors;
  grid: boolean;
  colorScales?: Record<string, TraceColorScale>;
  palette?: Colormap;
  x?: SiteAxis;
  y?: SiteAxis;
  xRange?: Record<string, TimeRange> | null;
  yRange?: Record<string, TimeRange> | null;
  theme?: Exclude<Theme, string>;
  controls?: Controls;
  glow?: Glow | null;
}
type SiteAxis = Omit<Axis, 'label' | 'grid'>;
export const defaultMonitorOptions: MonitorOptions = {
  follow: null, windowSeconds: 20, ahead: true, width: 1.5, interpolation: 'linear',
  display: 'auto', fillToZero: false, groupBy: 'all', colorBy: 'series', grid: true,
};

const categoricalMaps = new Set(colormaps().filter(map => map.kind === 'categorical').map(map => map.name));

export function traceColormap(monitor: MonitorOptions, firstColor: string, source: ReturnType<typeof traceColorSource>): Colormap {
  if (source) {
    const own = monitor.colorScales?.[source.key]?.palette;
    if (own) return own;
    if (monitor.palette && (typeof monitor.palette === 'string' ? !categoricalMaps.has(monitor.palette) : monitor.palette.kind !== 'categorical')) return monitor.palette;
    return 'viridis';
  }
  return monitor.palette ?? {
    kind: 'categorical', colors: [firstColor, '#0072b2', '#009e73', '#d55e00', '#cc79a7', '#56b4e9', '#e69f00', '#6c6c6c'],
  };
}

export interface TraceColorScale {
  palette?: Colormap;
  range?: TimeRange;
  centerZero?: boolean;
}

export const traceScaleKey = (quantity: Quantity | null, basis: Basis) => quantity ? basis + ':' + quantity.key : 'time';

/** Scale identity follows the measured quantity even when it moves between axes. */
export function traceColorSource(mode: MonitorOptions['colorBy'], x: Quantity | null, y: Quantity | null, signal: Quantity | null, basis: Basis) {
  if (!signal && mode === 'series') return null;
  const q = signal ?? (mode === 'x' ? x : mode === 'value' ? y : null);
  const measure = !signal && mode === 'value' ? basis : 'value';
  return q ? { key: traceScaleKey(q, measure), name: derivedOutput(q.output)?.label ?? q.output, unit: measureUnit(q.unit, measure), time: false }
    : { key: 'time', name: 'Time', unit: 's', time: true };
}

/** The domain a trace's color maps through: the range set, else `timeline` for time, else every value it takes. */
export function colorDomain(scale: TraceColorScale | undefined, timeline?: TimeRange) {
  const [low, high] = scale?.range ?? timeline ?? [NaN, NaN];
  const center = scale?.centerZero && !(low >= 0 || high <= 0) && { center: 0 };
  if (Number.isNaN(low)) return { domain: 'all' as const, ...center };
  const pad = low === high ? Math.max(1, Math.abs(low)) * 1e-9 : 0;
  return { domain: [low - pad, high + pad] as [number, number], ...center };
}

export interface PlotGroup { readonly id: string; readonly label: string; readonly columns: readonly string[] }

export interface PlotViewport {
  readonly follow?: Follow | null;
  /** The times shown, or across a plot of `[x, y]` the values; null frames what it draws. */
  readonly x: TimeRange | null;
  /** Null requests automatic value bounds. */
  readonly y: TimeRange | null;
}

/**
 * Where the plot draws its time axis, so controls can line up with it: its ends as CSS pixels in from the plot's left and right
 * edges, which hold as the plot is resized, and the times shown.
 */
export interface PlotAxis {
  readonly left: number;
  readonly right: number;
  readonly from: number;
  readonly to: number;
}

/** A null axis shows time. A pair of quantities reads the same elements. */
export interface PlotAxes {
  readonly x: Quantity | null;
  readonly y: Quantity | null;
  readonly color: Quantity | null;
  readonly basis: Basis;
  /** Time used for change and percent, or the first sample without one. */
  readonly reference: number | null;
  readonly canFillToZero: boolean;
}

/** One solver's axes, resolved against its own recording. */
export interface Subplot extends PlotAxes {
  readonly solver: string;
  /** The run's recording, which the network draws too: latkit fetches the detail the plot shows. */
  readonly source: Tiles;
  /** Each output's value at the reference, beside it by name (`Vm~from`) on its case table's rows. */
  readonly from: Data | null;
  /** The tables it draws: each case table that holds the quantities its lines read, or the table of the groups. */
  readonly tables: readonly string[];
  readonly groups?: readonly PlotGroup[];
}

export interface PlotData extends PlotAxes {
  readonly error?: ErrorMeasure;
  readonly subplots: readonly Subplot[];
  readonly baseHz: number;
  /** The submitted duration, which time colors span. */
  readonly timeline: TimeRange;
  /**
   * Where the plot looks, independent of the rows recorded and playback: a new one commands the view, as Fit, a new measure, or a
   * new run does, and a gesture makes none.
   */
  readonly camera: PlotViewport;
}
