import type { Axis, Colormap, Controls, Follow, Glow, Interpolation, Scene, Theme, Tiles } from 'latkit';
import type { Quantity } from './channels.js';
import type { Basis } from '../domain/measure.js';
import type { TimeRange } from '@gridkit/solver';

/** The dataset the plot draws: table `Trace`, a row per series, or `Group`, a row per group. */
export const plotDataset = 'simulation:plot';
/** What a group's row records of its series, frame by frame. */
export const bandFields = ['least', 'greatest', 'mean'] as const;

export interface MonitorOptions {
  follow: Follow | null;
  windowSeconds: number;
  ahead: boolean;
  width: number;
  interpolation: Interpolation;
  fill: 'none' | 'baseline' | 'band';
  baseline: number;
  fillOpacity: number;
  groupBy: 'all' | 'class';
  colorBy: 'series' | 'value';
  palette?: Colormap;
  x?: Axis;
  y?: Axis;
  timeRange?: TimeRange | null;
  valueRange?: TimeRange | null;
  title?: Scene['title'];
  theme?: Exclude<Theme, string>;
  controls?: Controls;
  glow?: Glow | null;
}
export const defaultMonitorOptions: MonitorOptions = {
  follow: null, windowSeconds: 20, ahead: true, width: 1.5, interpolation: 'linear', fill: 'none',
  baseline: 0, fillOpacity: 0.25, groupBy: 'all', colorBy: 'series',
};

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
  /** The recording of the series shown: latkit fetches the detail the plot window shows. */
  readonly source: Tiles;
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
