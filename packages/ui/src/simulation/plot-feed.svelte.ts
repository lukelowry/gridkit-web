import type { TimeRange } from '@gridkit/solver';
import { Patch, type RowIds } from 'latkit';
import type { Quantity } from './channels.js';
import { referenced, type Basis } from '../domain/measure.js';
import { defaultMonitorOptions, plotDataset, type MonitorOptions, type PlotData, type PlotGroup, type PlotViewport } from './plot.js';
import { Recording, type RecordingOptions } from './recording.js';
import type { Plan } from './results.worker.js';

export interface PlotFeedOptions extends RecordingOptions {
  /** The submitted duration, which the plot shows until zoomed. */
  timeline: TimeRange;
  /** The time shown, which a new recording reaches before the plot draws it. */
  time(): number;
}

/** What the plot was last asked to show. */
interface Shown {
  readonly columns: readonly string[];
  readonly groups: readonly PlotGroup[] | undefined;
  readonly basis: Basis;
  readonly reference: number | null;
}

/** The field of a plot's recording: its series' traces, or its groups' bands. */
const field = 'plot';
/** Closes a recording once it has opened, which a newer one replaced. */
const close = (recording: Promise<Recording> | undefined) => void recording?.then(opened => opened.close(), () => {});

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
  /** The recording of the series last asked for, until it can draw or another is. */
  #opening: Promise<Recording> | undefined;
  #viewport: PlotViewport | null = null;
  #settings = defaultMonitorOptions;

  constructor(private options: PlotFeedOptions) {}

  ready = true;
  get through() { return this.#recording?.through(field) ?? Infinity; }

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
   * Plots `quantity` as `basis` from `reference`, each series in the color of its place; or each of `groups` as the least, mean
   * and greatest of its series. Its values fit anew, and the times shown stay.
   */
  show(quantity: Quantity, basis: Basis, selectedReference: number | null, groups?: readonly PlotGroup[]) {
    const reference = referenced(basis) ? selectedReference : null;
    const columns = quantity.channels.map(channel => channel.column), shown = this.#shown;
    if (shown && shown.basis === basis && shown.reference === reference && shown.groups === groups && same(shown.columns, columns)) return;
    this.#shown = { columns, groups, basis, reference };
    this.ready = false;
    close(this.#opening);
    const [plan, ids]: [Plan, RowIds] = groups
      ? [{ kind: 'band', table: 'Group', groups: groups.map(group => group.columns), basis, reference }, groups.map(group => group.id)]
      : [{ kind: 'value', table: 'Trace', field: 'value', columns, basis, reference }, columns];
    const base = new Patch(plotDataset).axis('Time', 's').replace(plan.table, ids, { series: Float32Array.from(ids, (_, index) => index) });
    const opening = this.#opening = Recording.open(base, this.options);
    void opening.then(async recording => {
      await recording.follow(new Map([[field, plan]]), this.options.time());
      if (opening !== this.#opening) return;
      this.#opening = undefined;
      if (recording.through(field) === null) { recording.close(); this.clear(); return; }
      this.#recording?.close();
      this.ready = true;
      this.#recording = recording;
      if (this.#viewport) this.#viewport = { ...this.#viewport, y: this.#settings.valueRange ?? null };
      this.plot = { source: recording.source, quantity, basis, reference, camera: this.#viewport ?? this.#camera(), ...groups && { groups } };
      this.options.updated();
    }).catch((cause: unknown) => {
      close(opening);
      if (opening !== this.#opening) return;
      this.#opening = undefined;
      // Asked again, the same choice records anew.
      this.#shown = undefined;
      this.options.failed(cause);
    });
  }
  /** Shows nothing, and stops recording what it showed. */
  clear() {
    this.ready = true;
    close(this.#opening);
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
