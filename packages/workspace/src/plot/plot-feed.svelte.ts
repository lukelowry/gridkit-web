import type { TimeRange } from '@gridkit/solver';
import { fieldOf, referenced, type Basis } from '../domain/measure.js';
import { targetOfTable } from '../domain/data.js';
import { tablesOf, type Quantity } from '../simulation/channels.js';
import { bandField, defaultMonitorOptions, groupsOf, groupTable, traceScaleKey, type Grouping, type MonitorOptions, type PlotData, type PlotGroup, type PlotViewport } from './plot.js';
import { referenceRow } from '../simulation/results.js';
import type { RunFeed } from '../simulation/run-feed.svelte.js';

/** What the plot is asked to show: `y` against time, or against `x` of the same elements, colored by `color`; or the grouped samples of `band`. */
export interface PlotChoice {
  readonly x: Quantity | null;
  readonly y: Quantity | null;
  readonly color: Quantity | null;
  readonly basis: Basis;
  readonly reference: number | null;
  readonly canFillToZero: boolean;
  readonly band?: { readonly by: Grouping; readonly quantity: Quantity };
}
/** A choice as the run's recording holds it: the tables it draws, and the fields of them it reads. */
interface Asked { readonly choice: PlotChoice; readonly tables: readonly string[]; readonly names: readonly string[]; readonly groups?: readonly PlotGroup[] }

const sameChoice = (a: PlotChoice | undefined, b: PlotChoice) => !!a && a.x === b.x && a.y === b.y && a.color === b.color &&
  a.basis === b.basis && a.reference === b.reference && a.band?.by === b.band?.by;
const same = (a: readonly unknown[] | null | undefined, b: readonly unknown[] | null | undefined) =>
  a === b || (!!a && !!b && a.length === b.length && a.every((value, index) => value === b[index]));

/**
 * What the plot draws of the run's recording, and the camera over it. A choice asks the run's feed for the fields it reads, and
 * takes over the plot once they are recorded; latkit fits the values in view unless a vertical gesture pinned them. Only Fit and a
 * new measure command the camera. A gesture's camera is remembered for a plot drawn again, and changes nothing drawn.
 */
export class PlotFeed {
  plot = $state.raw<PlotData>();
  #asked = $state.raw<Asked>();
  #drawn: Asked | undefined;
  #viewport: PlotViewport | null = null;
  #settings = defaultMonitorOptions;

  constructor(private feed: RunFeed, private options: { baseHz: number; timeline(): TimeRange; time(): number }) {}

  /** Whether the plot draws what it was last asked to. */
  get ready() { return !this.#asked; }
  get through() { return this.#drawn ? this.feed.through(this.#drawn.names) : Infinity; }
  /** Where a plot drawn again opens: where gestures last left its camera, else where it was last told to be. */
  get opening(): PlotViewport { return this.#viewport ?? this.plot?.camera ?? { x: this.options.timeline(), y: null }; }

  #xKey(choice: PlotChoice | undefined) { return choice?.x ? traceScaleKey(choice.x, 'value') : 'time'; }
  #yRange(settings: MonitorOptions, choice = this.#drawn?.choice) {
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
    const previous = this.#settings, key = this.#xKey(this.#drawn?.choice);
    this.#settings = next;
    if (previous.follow !== next.follow || previous.windowSeconds !== next.windowSeconds ||
        !same(previous.xRange?.[key], next.xRange?.[key]) || !same(this.#yRange(previous), this.#yRange(next))) this.fit();
  }

  /**
   * Plots `choice`: each element a line, in the color of its place or of the value it takes; or each group of `y`'s series as
   * their least, mean and greatest. What was drawn stays until the run's recording holds every field it reads.
   */
  show(choice: PlotChoice) {
    const asked: PlotChoice = { ...choice, reference: referenced(choice.basis) ? choice.reference : null };
    if (sameChoice((this.#asked ?? this.#drawn)?.choice, asked)) return;
    const { x, y, color, basis, reference, band } = asked;
    let next: Asked;
    if (band) {
      const { by, quantity } = band, groups = groupsOf(quantity, by), table = groupTable(quantity.key, by);
      const fields = { least: bandField('least', basis, reference), greatest: bandField('greatest', basis, reference), mean: bandField('mean', basis, reference) };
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
    if (!next.names.length) { this.#asked = this.#drawn = undefined; this.plot = undefined; return; }
    this.#asked = next;
    this.update();
  }

  /** Draws what was asked once the run's recording holds every field it reads. */
  update() {
    const asked = this.#asked;
    if (!asked || !this.feed.source || !this.feed.holds(asked.names)) return;
    // Another quantity across starts where its own values lie; the same one keeps its range, and the values refit.
    if (this.#drawn?.choice.x !== asked.choice.x) this.#viewport = null;
    else if (this.#viewport) this.#viewport = { ...this.#viewport, y: this.#yRange(this.#settings, asked.choice) ?? null };
    this.#asked = undefined;
    this.#drawn = asked;
    const { x, y, color, basis, reference, canFillToZero } = asked.choice;
    this.plot = { baseHz: this.options.baseHz, source: this.feed.source, from: this.feed.reference, tables: asked.tables, y, x, color, basis, reference,
      canFillToZero, timeline: this.options.timeline(), camera: this.#viewport ?? this.#camera(asked.choice), ...asked.groups && { groups: asked.groups } };
  }
  /** Remembers where a gesture left the camera: it commands nothing. */
  viewport(viewport: PlotViewport) {
    this.#viewport = { ...viewport, x: viewport.x && [...viewport.x], y: viewport.y && [...viewport.y] };
  }
  fit() {
    if (!this.plot || !this.#drawn) return;
    this.#viewport = null;
    this.plot = { ...this.plot, camera: this.#camera(this.#drawn.choice) };
  }
}
