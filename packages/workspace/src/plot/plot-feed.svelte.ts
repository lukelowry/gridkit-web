import type { TimeRange } from 'solver';
import { fieldOf } from '../domain/measure.js';
import { targetOfTable } from '../domain/data.js';
import { tablesOf, type Quantity } from '../simulation/channels.js';
import { bandNames, defaultMonitorOptions, groupsOf, groupTable, traceScaleKey, type Grouping, type MonitorOptions, type PlotAxes, type Subplot, type PlotGroup, type PlotViewport } from './plot.js';
import { referenceRow } from '../results/protocol.js';
import type { RunFeed } from '../results/feed.svelte.js';

/** What the plot is asked to show: `y` against time, or against `x` of the same elements, colored by `color`; or the grouped samples of `band`. */
export interface PlotChoice extends PlotAxes {
  readonly band?: { readonly by: Grouping; readonly quantity: Quantity };
}
/** A choice as the run's recording holds it: the tables it draws, and the fields of them it reads. */
interface Asked { readonly choice: PlotChoice; readonly tables: readonly string[]; readonly names: readonly string[]; readonly groups?: readonly PlotGroup[] }

// A replacement recording may supply the same axes through different channel objects.
const sameChoice = (a: PlotChoice | undefined, b: PlotChoice) => !!a &&
  a.x?.key === b.x?.key && a.y?.key === b.y?.key && a.color?.key === b.color?.key &&
  a.basis === b.basis && a.reference === b.reference && a.band?.by === b.band?.by;
const same = (a: readonly unknown[] | null | undefined, b: readonly unknown[] | null | undefined) =>
  a === b || (!!a && !!b && a.length === b.length && a.every((value, index) => value === b[index]));

/** One camera belongs to the study, independent of the order in which solver rows arrive. */
export class PlotCamera {
  #viewport: PlotViewport | null = null;
  #settings = defaultMonitorOptions;

  #choice: PlotChoice | undefined;
  camera = $state.raw<PlotViewport>();
  constructor(private options: { timeline(): TimeRange; time(): number }) {}

  /** Where a plot drawn again opens: where gestures last left its camera, else where it was last told to be. */
  get opening(): PlotViewport { return this.#viewport ?? this.camera ?? { x: this.options.timeline(), y: null }; }

  #xKey(choice: PlotChoice | undefined) { return choice?.x ? traceScaleKey(choice.x, 'value') : 'time'; }
  #yRange(settings: MonitorOptions, choice = this.#choice) {
    if (!choice) return;
    return settings.yRange?.[traceScaleKey(choice.y, choice.basis)] ?? (choice.y ? undefined : this.options.timeline());
  }
  #camera(choice: PlotChoice): PlotViewport {
    const { windowSeconds: width, follow, xRange } = this.#settings, y = this.#yRange(this.#settings, choice) ?? null;
    // A plot of `[x, y]` frames the values it draws, and follows no time.
    if (choice.x) return { x: xRange?.[this.#xKey(choice)] ?? null, y };
    const at = this.options.time(), low = this.options.timeline()[0];
    let x: TimeRange = this.options.timeline();
    if (follow === 'trail') x = [at - width, at];
    else if (follow === 'center') x = [at - width / 2, at + width / 2];
    else if (follow) x = [low, low + width];
    return { x: xRange?.time ?? x, y, ...follow && { follow } };
  }

  configure(next: MonitorOptions) {
    const previous = this.#settings, key = this.#xKey(this.#choice);
    this.#settings = next;
    if (previous.follow !== next.follow || previous.windowSeconds !== next.windowSeconds ||
        !same(previous.xRange?.[key], next.xRange?.[key]) || !same(this.#yRange(previous), this.#yRange(next))) this.fit();
  }

  show(choice: PlotChoice) {
    if (sameChoice(this.#choice, choice)) return;
    if (this.#choice?.x?.key !== choice.x?.key) this.#viewport = null;
    else if (this.#viewport) this.#viewport = { ...this.#viewport, y: this.#yRange(this.#settings, choice) ?? null };
    this.#choice = choice;
    this.camera = this.#viewport ?? this.#camera(choice);
  }
  viewport(viewport: PlotViewport) {
    this.#viewport = { ...viewport, x: viewport.x && [...viewport.x], y: viewport.y && [...viewport.y] };
  }
  fit() {
    this.#viewport = null;
    if (this.#choice) this.camera = this.#camera(this.#choice);
  }
}

/** Resolve one shared trace against this recording's own channels and columns. */
export class PlotFeed {
  plot = $state.raw<Subplot>();
  #asked = $state.raw<Asked>();
  #drawn: Asked | undefined;
  constructor(private feed: RunFeed, private solver: string) {}
  get ready() { return !this.#asked; }
  through = $state(Infinity);

  clear() {
    if (!this.#asked && !this.#drawn) return;
    this.#asked = this.#drawn = undefined;
    this.through = Infinity;
    this.plot = undefined;
    this.feed.plot([], null);
  }

  /**
   * Plots `choice`: each element a line, in the color of its place or of the value it takes; or each group of `y`'s series as
   * their least, mean and greatest. What was drawn stays until the run's recording holds every field it reads.
   */
  show(asked: PlotChoice) {
    if (sameChoice((this.#asked ?? this.#drawn)?.choice, asked)) return;
    const { x, y, color, basis, reference, band } = asked;
    let next: Asked;
    if (band) {
      const { by, quantity } = band, groups = groupsOf(quantity, by), table = groupTable(groups.map(group => group.id));
      const fields = bandNames(quantity, basis, reference);
      next = { choice: asked, tables: [table], groups, names: this.feed.plot([], { name: `${table}:${fields.mean}`,
        plan: { kind: 'band', table, groups: groups.map(group => group.columns), basis, reference: referenceRow(reference), fields } }) };
    } else {
      // Each line runs through the case tables that hold every quantity it draws, and reads a color where its table records one.
      const tables = y ? tablesOf(y).filter(table => !x || tablesOf(x).includes(table)) : tablesOf(x!);
      const reads = [...y ? [{ quantity: y, basis }] : [], ...x ? [{ quantity: x, basis: 'value' as const }] : [], ...color ? [{ quantity: color, basis: 'value' as const }] : []];
      const fields = tables.flatMap(table => reads.filter(read => tablesOf(read.quantity).includes(table))
        .map(read => ({ ...targetOfTable(table), field: fieldOf({ output: read.quantity.output, basis: read.basis }) })));
      next = { choice: asked, tables, names: this.feed.plot(fields, null) };
    }
    if (!next.names.length) { this.clear(); return; }
    this.#asked = next;
    this.update();
  }

  /** Draws what was asked once the run's recording holds every field it reads. */
  update() {
    const asked = this.#asked;
    if (asked && this.feed.source && this.feed.holds(asked.names)) {
      this.#asked = undefined;
      this.#drawn = asked;
      this.plot = { solver: this.solver, source: this.feed.source, valueAt: this.feed.valueAt, from: this.feed.reference,
        tables: asked.tables, ...asked.choice, ...asked.groups && { groups: asked.groups } };
    }
    if (this.#drawn) this.through = this.feed.through(this.#drawn.names);
  }
}
