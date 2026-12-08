import type { TimeRange } from '@gridkit/solver';
import { Data, Patch } from 'latkit';
import type { Quantity } from './channels.js';
import { referenced, type Basis } from '../domain/measure.js';
import { traceScaleKey, timeOnX, bandField, defaultMonitorOptions, fromField, groupings, groupsOf, plotDataset, plotReferenceDataset, plotTable, seriesField, type Grouping, type MonitorOptions, type PlotData, type PlotGroup, type PlotViewport } from './plot.js';
import { Recording, type RecordingOptions } from './recording.js';
import type { Plan } from './results.worker.js';

export interface PlotFeedOptions extends RecordingOptions {
  /** The submitted duration, which the plot shows until zoomed. */
  timeline: TimeRange;
}

/** What the plot was last asked to show. */
interface Shown {
  readonly timeColors: MonitorOptions['interpolation'] | null;
  readonly quantity: Quantity;
  readonly by: Grouping | undefined;
  readonly basis: Basis;
  readonly reference: number | null;
}

/** Each row's place among its table's, which colors it. */
const series = (count: number) => Float32Array.from({ length: count }, (_, index) => index);

const same = (a: readonly unknown[] | undefined, b: readonly unknown[] | undefined) =>
  a === b || (!!a && !!b && a.length === b.length && a.every((value, index) => value === b[index]));

/**
 * What the plot draws: one recording of the run, each series' value at the reference beside it, and the camera over them. The
 * recording holds a table of each quantity's series and of its groups by each grouping. A quantity's series are one field of
 * their table, as the run records them, whose change the plot's scene measures from their values at the reference: a new basis
 * or reference records nothing, and reads one row. A grouping's bands are a field for each measure, measured as they are
 * recorded. A field is recorded from the run's first row when first shown, and kept: only the one shown records on, and one
 * shown again goes on from the row it held. A choice takes over the plot once it can draw; latkit fits the values in view unless
 * a vertical gesture pinned them. Only Fit and a new measure command the camera. A gesture's camera is remembered for a plot
 * drawn again, and changes nothing drawn.
 */
export class PlotFeed {
  plot = $state.raw<PlotData>();
  /** Each series' value at the reference its change is measured from, on its quantity's table. */
  #from = new Data(plotReferenceDataset);
  #life = new AbortController();
  #shown: Shown | undefined;
  #recording: Promise<Recording> | undefined;
  #opened: Recording | undefined;
  /** Each table of groups' groups. */
  #groups = new Map<string, readonly PlotGroup[]>();
  /** The recording's name of the choice the plot draws. */
  #drawn: string | undefined;
  #viewport: PlotViewport | null = null;
  #settings = defaultMonitorOptions;

  constructor(private options: PlotFeedOptions) {}

  ready = true;
  get through() { return this.#drawn === undefined ? Infinity : this.#opened?.through(this.#drawn) ?? Infinity; }

  /** Where a plot drawn again opens: where gestures last left its camera, else where it was last told to be. */
  get opening(): PlotViewport { return this.#viewport ?? this.plot?.camera ?? this.#camera(); }

  #yRange(settings: MonitorOptions) {
    return this.#shown && settings.yRange?.[traceScaleKey(this.#shown.quantity, this.#shown.basis)];
  }

  #camera(): PlotViewport {
    const { windowSeconds: width, follow, xRange } = this.#settings;
    const at = this.options.time(), low = this.options.timeline[0];
    let x = this.options.timeline;
    if (follow === 'trail') x = [at - width, at];
    else if (follow === 'center') x = [at - width / 2, at + width / 2];
    else if (follow) x = [low, low + width];
    return { x: xRange?.time ?? x, y: this.#yRange(this.#settings) ?? null, ...follow && { follow } };
  }

  configure(next: MonitorOptions) {
    const previous = this.#settings;
    this.#settings = next;
    if (previous.follow !== next.follow || previous.windowSeconds !== next.windowSeconds ||
        !same(previous.xRange?.time, next.xRange?.time) ||
        !same(this.#yRange(previous), this.#yRange(next))) this.fit();
  }

  /** Starts on `quantities`, what the run offers to plot, once it has recorded some: opens its plot recording, a table for each. */
  start(quantities: readonly Quantity[]) {
    const base = new Patch(plotDataset).axis('Time', 's');
    for (const quantity of quantities) {
      base.replace(plotTable(quantity), quantity.channels.map(channel => channel.column), { series: series(quantity.channels.length) });
      for (const by of groupings) {
        const table = plotTable(quantity, by), groups = groupsOf(quantity, by);
        this.#groups.set(table, groups);
        base.replace(table, groups.map(group => group.id), { series: series(groups.length) });
      }
    }
    const recording = this.#recording = Recording.open(base, this.options);
    recording.then(opened => { this.#opened = opened; }, () => {});
  }

  /**
   * Plots `quantity` as `basis` from `reference`, each series in the color of its place; or, grouped by `by`, each group as the
   * least, mean and greatest of its series. Its values fit anew, and the times shown stay.
   */
  show(quantity: Quantity, basis: Basis, selectedReference: number | null, by?: Grouping) {
    const reference = referenced(basis) ? selectedReference : null, shown = this.#shown, opening = this.#recording;
    const timeColors = timeOnX(this.#settings.colorBy) ? this.#settings.interpolation : null;
    if (!opening || (shown && shown.timeColors === timeColors && shown.quantity === quantity && shown.by === by && shown.basis === basis && shown.reference === reference)) return;
    const asked = this.#shown = { quantity, by, basis, reference, timeColors };
    this.ready = false;
    const table = plotTable(quantity, by), groups = by && this.#groups.get(table), columns = quantity.channels.map(channel => channel.column);
    const plan: Plan = groups
      ? { kind: 'band', table, groups: groups.map(group => group.columns), basis, reference,
          fields: { least: bandField('least', basis, reference), greatest: bandField('greatest', basis, reference), mean: bandField('mean', basis, reference) } }
      : { kind: 'value', table, field: seriesField, columns };
    if (timeColors) plan.timeColors = { duration: this.options.timeline[1], interpolation: timeColors };
    const name = `${table}:${plan.kind === 'band' ? plan.fields.mean : plan.field}${timeColors ? '/time/' + timeColors : ''}`;
    void opening.then(async recording => {
      if (asked !== this.#shown) return;
      // Series it holds already record on from the row they were at: a new measure of them reads only their values at the reference.
      const [from] = await Promise.all([
        groups || !referenced(basis) ? null : this.options.results.valuesAt(columns, reference, this.#life.signal),
        recording.follow(new Map([[name, plan]]))]);
      if (asked !== this.#shown) return;
      if (from) this.#from.replace(table, columns, { [fromField]: from });
      this.ready = true;
      if (recording.through(name) === null) {
        // The run recorded nothing of it: asked again, it reads again.
        this.#shown = undefined;
        this.#drawn = undefined;
        this.plot = undefined;
      } else {
        this.#drawn = name;
        if (this.#viewport) this.#viewport = { ...this.#viewport, y: this.#yRange(this.#settings) ?? null };
        this.plot = { source: recording.source, from: this.#from, table, quantity, basis, reference, ...timeColors && { timeColors: { timeline: this.options.timeline, interpolation: timeColors } }, camera: this.#viewport ?? this.#camera(), ...groups && { groups } };
      }
      this.options.updated();
    }).catch((cause: unknown) => {
      if (asked !== this.#shown) return;
      // Asked again, the same choice records on.
      this.#shown = undefined;
      this.options.failed(cause);
    });
  }
  suspend() {
    this.#shown = undefined;
    this.#drawn = undefined;
    this.#opened?.stop();
  }
  /** Remembers where a gesture left the camera: it commands nothing, and what is shown is fetched without asking. */
  viewport(viewport: PlotViewport) { this.#viewport = { ...viewport, x: [...viewport.x], y: viewport.y ? [...viewport.y] : null }; }
  fit() {
    if (!this.plot) return;
    this.#viewport = null;
    this.plot = { ...this.plot, camera: this.#camera() };
  }
  /** Stops recording, and removes the recording's files. */
  close() {
    this.#shown = undefined;
    this.#life.abort();
    void this.#recording?.then(recording => recording.close(), () => {});
    this.#from.destroy();
  }
}
