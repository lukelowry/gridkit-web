import type { TimeRange } from '@gridkit/solver';
import type { Quantity } from './channels.js';
import type { Basis } from '../domain/measure.js';
import { defaultMonitorOptions, type MonitorOptions, type PlotData, type PlotGroup, type PlotViewport } from './plot.js';
import type { RunResults } from './results.js';
import type { TileSet } from './results.worker.js';

export interface PlotFeedOptions {
  /** The run's results, which its session owns. */
  results: RunResults;
  /** The submitted duration, which the plot shows until zoomed. */
  timeline: TimeRange;
  time(): number;
}

const same = (a: readonly unknown[] | undefined, b: readonly unknown[] | undefined) =>
  a === b || (!!a && !!b && a.length === b.length && a.every((value, index) => value === b[index]));

/**
 * What the plot draws: a quantity's time tiles, and the camera over them. latkit fetches the detail the plot window shows, and fits
 * the values in view unless a vertical gesture pinned them; only Fit and a new measure command the camera. A gesture's camera is
 * remembered for a plot drawn again, and changes nothing drawn.
 */
export class PlotFeed {
  plot = $state.raw<PlotData>();
  #set: TileSet | undefined;
  #viewport: PlotViewport | null = null;
  #settings = defaultMonitorOptions;

  constructor(private options: PlotFeedOptions) {}

  /** Where a plot drawn again opens: where gestures last left its camera, else where it was last told to be. */
  get opening(): PlotViewport { return this.#viewport ?? this.plot?.camera ?? this.#camera(); }

  #camera(): PlotViewport {
    const { windowSeconds: width, follow, timeRange, valueRange } = this.#settings;
    const at = this.options.time(), low = this.options.timeline[0];
    let x = this.options.timeline;
    if (follow === 'trail') x = [at - width, at];
    else if (follow === 'center') x = [at - width / 2, at + width / 2];
    else if (follow) x = [low, low + width];
    return { x: timeRange ?? x, y: valueRange ?? null, ...follow && { follow } };
  }

  configure(next: MonitorOptions) {
    const previous = this.#settings;
    this.#settings = next;
    if (previous.follow !== next.follow || previous.windowSeconds !== next.windowSeconds ||
        !same(previous.timeRange ?? undefined, next.timeRange ?? undefined) ||
        !same(previous.valueRange ?? undefined, next.valueRange ?? undefined)) this.fit();
  }

  /**
   * Plots `quantity` as `basis` from `reference`, each series in the color `series` gives it, or by its place: its values fit anew,
   * and the times shown stay.
   */
  show(quantity: Quantity, basis: Basis, reference: number | null, series?: readonly number[], groups?: readonly PlotGroup[]) {
    const columns = quantity.channels.map(channel => channel.column), shown = this.#set;
    if (this.plot && shown && shown.basis === basis && shown.reference === reference && shown.groups === groups && same(shown.series, series) && same(shown.columns, columns)) return;
    const set: TileSet = { columns, ...series && { series }, ...groups && { groups }, basis, reference }, source = this.options.results.tiles(set);
    this.#set = set;
    if (this.#viewport) this.#viewport = { ...this.#viewport, y: this.#settings.valueRange ?? null };
    const camera = this.#viewport ?? this.#camera();
    this.plot = { source, quantity, basis, reference, camera, ...groups && { groups } };
  }
  clear() { this.plot = undefined; this.#set = undefined; }
  /** Remembers where a gesture left the camera: it commands nothing, and what is shown is fetched without asking. */
  viewport(viewport: PlotViewport) { this.#viewport = { ...viewport, x: [...viewport.x], y: viewport.y ? [...viewport.y] : null }; }
  fit() {
    if (!this.plot) return;
    this.#viewport = null;
    this.plot = { ...this.plot, camera: this.#camera() };
  }
}
