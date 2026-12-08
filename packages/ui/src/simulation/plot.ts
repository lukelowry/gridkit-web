import { colormaps } from 'latkit';
import type { Axis, Colormap, Controls, Data, Follow, Glow, Interpolation, Scene, Theme, Tiles } from 'latkit';
import type { Quantity } from './channels.js';
import { measureUnit, type Basis } from '../domain/measure.js';
import type { TimeRange } from '@gridkit/solver';

/** The dataset the plot draws: the run's plot recording, which holds a table of each quantity's series, a row each, and of its groups by each grouping, a row each. */
export const plotDataset = 'simulation:plot';
/** What a group's row records of its series, frame by frame. */
export const bandFields = ['least', 'greatest', 'mean'] as const;
/** How a quantity's series group into bands: all of its scope together, or each class. */
export const groupings = ['all', 'class'] as const;
export type Grouping = typeof groupings[number];

/** The table of the plot's recording that holds `quantity`'s series, or its groups by `by`. */
export const plotTable = (quantity: Quantity, by?: Grouping) => by ? `${quantity.key}/${by}` : quantity.key;
/** The dataset beside the plot's recording that holds each series' value at the reference, on its quantity's table. */
export const plotReferenceDataset = 'simulation:plot:reference';
/** The field of a quantity's table its series record, each as the run records it: the plot's scene measures it. */
export const seriesField = 'value';
/** The field of the reference dataset that holds each series' value at the reference. */
export const fromField = 'from';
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
    const label = by === 'class' && channel.class ? channel.class : quantity.scope;
    let group = groups.get(label);
    if (!group) groups.set(label, group = { id: JSON.stringify([by, label]), label, columns: [] });
    group.columns.push(channel.column);
  }
  return [...groups.values()];
}

export const traceColors = { series: 'Series', x: 'X', value: 'Y', time: 'Time' } as const;

export interface MonitorOptions {
  follow: Follow | null;
  windowSeconds: number;
  ahead: boolean;
  width: number;
  interpolation: Interpolation;
  fill: 'none' | 'baseline' | 'band';
  baseline: number;
  fillOpacity: number;
  groupBy: Grouping;
  colorBy: keyof typeof traceColors;
  colorScales?: Record<string, TraceColorScale>;
  palette?: Colormap;
  x?: Axis;
  y?: Axis;
  xRange?: Record<string, TimeRange> | null;
  yRange?: Record<string, TimeRange> | null;
  title?: Scene['title'];
  theme?: Exclude<Theme, string>;
  controls?: Controls;
  glow?: Glow | null;
}
export const defaultMonitorOptions: MonitorOptions = {
  follow: null, windowSeconds: 20, ahead: true, width: 1.5, interpolation: 'linear', fill: 'none',
  baseline: 0, fillOpacity: 0.25, groupBy: 'all', colorBy: 'series',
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

export const timeOnX = (mode: MonitorOptions['colorBy']) => mode === 'time' || mode === 'x';

export const traceScaleKey = (quantity: Quantity | null, basis: Basis) => quantity ? basis + ':' + quantity.key : 'time';

/** Scale identity follows the measured quantity even when it moves between axes. */
export function traceColorSource(mode: MonitorOptions['colorBy'], x: Quantity | null, y: Quantity | null, signal: Quantity | null, basis: Basis) {
  if (!signal && mode === 'series') return null;
  const q = signal ?? (mode === 'x' ? x : mode === 'value' ? y : null);
  const measure = !signal && mode === 'value' ? basis : 'value';
  return q ? { key: traceScaleKey(q, measure), name: q.output, unit: measureUnit(q.unit, measure), time: false }
    : { key: 'time', name: 'Time', unit: 's', time: true };
}

export function colorDomain(scale: TraceColorScale | undefined, extent?: TimeRange) {
  const bounds = scale?.range ?? extent;
  if (!bounds) return { domain: 'all' as const, ...scale?.centerZero && { center: 0 } };
  let [low, high] = bounds;
  if (!scale?.range && scale?.centerZero) { high = Math.max(Math.abs(low), Math.abs(high)); low = -high; }
  if (low === high) { const pad = Math.max(1, Math.abs(low)) * 1e-9; low -= pad; high += pad; }
  return { domain: [low, high] as [number, number], ...scale?.centerZero && low < 0 && high > 0 && { center: 0 } };
}

// A native plot colors a whole row at once. Give each time interval its own sampled field on the same row.
export const timeSteps = 32;
export const timeField = (field: string, step: number, interpolation: Interpolation) => field + '/time/' + interpolation + '/' + step;
export const timeStep = (time: number, duration: number) => Math.max(0, Math.min(timeSteps - 1, Math.floor(time / duration * timeSteps)));

export interface PlotGroup { readonly id: string; readonly label: string; readonly columns: readonly string[] }

export interface PlotViewport {
  readonly follow?: Follow | null;
  readonly x: TimeRange;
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

/** What the plot draws, independent of execution and transport. */
export interface PlotData {
  /** The run's plot recording: latkit fetches the detail the plot window shows. */
  readonly source: Tiles;
  /** Each series' value at the reference, which the scene measures its change from. */
  readonly from: Data;
  /** The table of it drawn: the quantity's series, or its groups. */
  readonly table: string;
  readonly timeColors?: { timeline: TimeRange; interpolation: Interpolation };
  readonly quantity: Quantity;
  readonly groups?: readonly PlotGroup[];
  /** What the traces show of it. */
  readonly basis: Basis;
  /** The time they deviate from, or the first sample without one. */
  readonly reference: number | null;
  /**
   * Where the plot looks, independent of the rows recorded and playback: a new one commands the view, as Fit, a new measure, or a
   * new run does, and a gesture makes none.
   */
  readonly camera: PlotViewport;
}
