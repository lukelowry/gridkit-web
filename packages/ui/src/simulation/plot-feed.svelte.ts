import type { TimeRange } from '@gridkit/solver';
import type { RowIds } from 'latkit';
import type { Quantity } from './channels.js';
import type { Basis } from '../domain/measure.js';
import { defaultMonitorOptions, plotDataset, type MonitorOptions, type PlotData, type PlotGroup, type PlotViewport } from './plot.js';
import { record, type Recording, type RecordingOptions } from './recording.js';
import type { Plan } from './results.worker.js';

export interface PlotFeedOptions extends RecordingOptions {
  /** The submitted duration, which the plot shows until zoomed. */
  timeline: TimeRange;
}

/** What the plot was last asked to show. */
interface Shown {
  readonly columns: readonly string[];
  readonly series: readonly number[] | undefined;
  readonly groups: readonly PlotGroup[] | undefined;
  readonly basis: Basis;
  readonly reference: number | null;
}

const same = (a: readonly unknown[] | undefined, b: readonly unknown[] | undefined) =>
  a === b || (!!a && !!b && a.length === b.length && a.every((value, index) => value === b[index]));

/**
 * What the plot draws: a recording of the series shown, and the camera over it. Each new choice of series or measure records
 * anew, and takes over the plot once it can draw; latkit fits the values in view unless a vertical gesture pinned them. Only Fit
 * and a new measure command the camera. A gesture's camera is remembered for a plot drawn again, and changes nothing drawn.
 */
export class PlotFeed {
  plot = $state.raw<PlotData>();
  #shown: Shown | undefined;
  #recording: Recording | undefined;
  #opening: Recording | undefined;
  #viewport: PlotViewport | null = null;
  #settings = defaultMonitorOptions;

  constructor(private options: PlotFeedOptions) {}

  ready = true;
  get through() { return this.#recording?.through ?? Infinity; }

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
   * Plots `quantity` as `basis` from `reference`, each series in the color `series` gives it, or by its place; or each of
   * `groups` as the least, mean and greatest of its series. Its values fit anew, and the times shown stay.
   */
  show(quantity: Quantity, basis: Basis, selectedReference: number | null, series?: readonly number[], groups?: readonly PlotGroup[]) {
    const reference = basis === 'value' ? null : selectedReference;
    const columns = quantity.channels.map(channel => channel.column), shown = this.#shown;
    if (shown && shown.basis === basis && shown.reference === reference && shown.groups === groups && same(shown.series, series) && same(shown.columns, columns)) return;
    this.#shown = { columns, series, groups, basis, reference };
    this.ready = false;
    this.#opening?.close();
    const [plan, ids, order]: [Plan, RowIds, readonly number[]] = groups
      ? [{ kind: 'band', table: 'Group', groups: groups.map(group => group.columns), basis, reference },
        groups.map(group => group.id), groups.map((_, index) => index)]
      : [{ kind: 'value', table: 'Trace', field: 'value', columns, basis, reference },
        columns, series ?? columns.map((_, index) => index)];
    const recording = this.#opening = record(plotDataset, plan, ids, { series: Float32Array.from(order) }, this.options);
    void recording.ready.then(source => {
      if (recording !== this.#opening) return;
      this.#opening = undefined;
      if (!source) { recording.close(); this.clear(); return; }
      this.#recording?.close();
      this.ready = true;
      this.#recording = recording;
      if (this.#viewport) this.#viewport = { ...this.#viewport, y: this.#settings.valueRange ?? null };
      this.plot = { source, quantity, basis, reference, camera: this.#viewport ?? this.#camera(), ...groups && { groups } };
      this.options.updated();
    }, cause => {
      if (recording !== this.#opening) return;
      this.#opening = undefined;
      // Asked again, the same choice records anew.
      this.#shown = undefined;
      this.options.failed(cause);
    });
  }
  /** Shows nothing, and stops recording what it showed. */
  clear() {
    this.ready = true;
    this.#opening?.close();
    this.#opening = undefined;
    this.#shown = undefined;
    this.plot = undefined;
    this.#recording?.close();
    this.#recording = undefined;
    this.options.updated();
  }
  /** Remembers where a gesture left the camera: it commands nothing, and what is shown is fetched without asking. */
  viewport(viewport: PlotViewport) { this.#viewport = { ...viewport, x: [...viewport.x], y: viewport.y ? [...viewport.y] : null }; }
  fit() {
    if (!this.plot) return;
    this.#viewport = null;
    this.plot = { ...this.plot, camera: this.#camera() };
  }
}
