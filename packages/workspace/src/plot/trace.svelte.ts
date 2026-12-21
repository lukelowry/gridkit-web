import { outputIds } from 'formats';
import { derivedOutput, recordedField, type Basis } from 'solver';
import type { Command, Submenu } from '../menu.js';
import { percentable, referenced } from '../domain/measure.js';
import { sampledField, signalLabel } from '../domain/signals.js';
import { signalChoices } from '../domain/signal-choices.js';
import { canColorChannels, overlap, type Quantity } from '../simulation/channels.js';
import type { PlotChoice } from './plot-feed.svelte.js';
import { individualLimit, type MonitorOptions } from './plot.js';

type Axis = 'x' | 'y';
type Axes = Record<Axis, Quantity | null>;
/** A trace by its quantities' keys: what the next run restores of it. */
export type TraceSelection = Record<Axis | 'color', string | null>;

/** What a trace reads of its run, and tells it. */
interface TraceOf {
  /** The quantities the run records, which the trace reads. */
  quantities(): readonly Quantity[];
  /** The trace changed; `moved` when its reference time did. */
  changed(moved: boolean): void;
}

/**
 * What the plot traces of a run: `y` against time, or against `x` of the same elements, colored by `color`, measured as `basis`
 * from `reference`. Its quantities are kept as they are: a large case's hold thousands of channels each.
 */
export class Trace {
  /** A null axis reads solver time. At least one axis must carry a quantity. */
  axes = $state.raw<Axes>({ x: null, y: null });
  color = $state.raw<Quantity | null>(null);
  /** How the plot measures its quantity. */
  basis = $state<Basis>('value');
  /** The time deviations are measured from, or the first sample without one. */
  reference = $state<number | null>(null);

  constructor(basis: Basis, private run: TraceOf) { this.basis = basis; }

  /** Qualify a shared signal name wherever the class menu is no longer visible. */
  label(q: Quantity, unit = q.unit, compact = false) {
    const name = signalLabel(q.output, unit, compact);
    return this.run.quantities().some(other => other.output === q.output && other.scope !== q.scope) ? q.scope + ' ' + name : name;
  }

  /** The plot picker belongs to this recording, independent of edits to the next study. */
  get signals(): Submenu[] {
    const groups = new Map<string, Command[]>();
    for (const quantity of this.run.quantities()) {
      const { scope, output, unit } = quantity;
      const derived = derivedOutput(output);
      const label = derived ? 'Derived' : scope;
      let items = groups.get(label);
      if (!items) groups.set(label, items = []);
      items.push({
        label: derived?.label ?? output, detail: unit, description: derived?.calculation ?? quantity.label,
        checked: !this.axes.x && this.axes.y === quantity,
        tutorial: scope === 'Bus' && output === outputIds.angle ? 'signal' : undefined,
        run: () => this.selectAxes({ x: null, y: quantity }),
      });
    }
    return Array.from(groups, ([label, items]) => ({
      label, count: items.length, selected: items.some(item => item.checked), groups: [items],
      tutorial: label === 'Bus' ? 'signal' : undefined,
    }));
  }

  /** Choices for an axis or the trace color. */
  choices(target: Axis | 'color') {
    const quantities = this.run.quantities();
    const axisChange = (q: Quantity | null) => target === 'x' ? { x: q } : { y: q };
    const selected = target === 'color' ? this.color : this.axes[target];
    const groups = signalChoices(quantities, q => sampledField(q.output), q => ({
      label: signalLabel(q.output), description: q.label,
      ...quantities.some(other => other !== q && other.output === q.output) && { detail: [q.scope, q.unit].filter(Boolean).join(', ') },
      checked: q.key === selected?.key,
      disabled: target === 'color' ? !this.canColor(q) : !this.canMap(axisChange(q)),
      run: () => target === 'color' ? this.selectColor(q) : this.selectAxes(axisChange(q)),
    }));
    if (target !== 'x' && target !== 'y') return groups;
    return [[{ label: 'Time', checked: !selected, run: () => this.selectAxes(axisChange(null)) }], ...groups];
  }

  get selection(): TraceSelection {
    return { x: this.axes.x?.key ?? null, y: this.axes.y?.key ?? null, color: this.color?.key ?? null };
  }

  /** The requested axes, with a band when the monitor groups a time series. */
  choice(monitor: MonitorOptions): PlotChoice | null {
    const { x, y } = this.axes;
    if (!y && !x) return null;
    const { mode, canFillToZero } = this.resolveDisplay(monitor.display);
    const choice = { x, y, color: this.color, basis: this.basis, reference: referenced(this.basis) ? this.reference : null, canFillToZero };
    if (!y || mode === 'lines') return choice;
    // Adding the nominal frequency commutes with min, mean and max. Percent uses the absolute reference.
    const field = recordedField(y.output);
    const quantity = field === y.output || this.basis === 'percent' ? y : this.run.quantities().find(q => q.output === field)!;
    return { ...choice, band: { by: monitor.groupBy, quantity } };
  }

  /**
   * On the run's first rows: what `previous` traced where this run records it, else bus voltage magnitude, else the first quantity.
   * The run draws it as it starts its feeds.
   */
  restore(previous: TraceSelection | undefined) {
    const quantities = this.run.quantities(), restore = (key?: string | null) => quantities.find(q => q.key === key);
    const voltage = quantities.find(quantity => quantity.output === outputIds.voltage && quantity.channels[0]?.element.collection === 'buses');
    const x = restore(previous?.x) ?? null;
    const y = x && previous?.y === null ? null : restore(previous?.y) ?? voltage ?? quantities[0] ?? null;
    this.axes = this.#resolveAxes({ x, y }) ?? { x: null, y };
    const color = restore(previous?.color);
    this.color = color && this.canColor(color) ? color : null;
    this.#measurable();
  }

  /** Resolve the preference against this trace without changing it when a mapping rules out grouping. */
  resolveDisplay(display: MonitorOptions['display']) {
    const { x, y } = this.axes;
    const timeSeries = x === null && y !== null;
    const canGroup = timeSeries && this.color === null;
    const grouped = canGroup && (display === 'range' || (display === 'auto' && y.channels.length > individualLimit));
    return {
      mode: grouped ? 'range' : 'lines',
      canGroup,
      canFillToZero: timeSeries && !grouped && this.basis === 'value',
    } as const;
  }

  canColor(quantity: Quantity) {
    const { x, y } = this.axes;
    return y ? canColorChannels(x, y, quantity) : !!x && canColorChannels(null, x, quantity);
  }
  selectColor(quantity: Quantity | null) {
    if (quantity && (!this.run.quantities().includes(quantity) || !this.canColor(quantity))) return;
    if (this.color === quantity) return;
    this.color = quantity;
    this.run.changed(false);
  }

  #resolveAxes(change: Partial<Axes>): Axes | null {
    const next = { ...this.axes, ...change }, quantities = this.run.quantities();
    if (Object.values(change).some(q => q && !quantities.includes(q))) return null;
    // Moving time to the other axis swaps a single signal with it.
    if (!next.x && !next.y) {
      if (change.y === null && change.x === undefined) next.x = this.axes.y;
      if (change.x === null && change.y === undefined) next.y = this.axes.x;
      return next.x || next.y ? next : null;
    }
    return next.x && next.y && !overlap(next.x, next.y) ? null : next;
  }

  canMap(change: Partial<Axes>) { return !!this.#resolveAxes(change); }

  selectAxes(change: Partial<Axes>) {
    const next = this.#resolveAxes(change);
    if (!next) return;
    if (next.x === this.axes.x && next.y === this.axes.y) return;
    this.axes = next;
    if (this.color && !this.canColor(this.color)) this.color = null;
    this.#measurable();
    this.run.changed(false);
  }
  /** Keeps a basis the quantity has: an angle's or a deviation's percent reads as its change. */
  #measurable() {
    const y = this.axes.y;
    if (!y) this.basis = 'value';
    else if (this.basis === 'percent' && !percentable(y.output, y.unit)) this.basis = 'change';
  }

  /**
   * Shows `basis` from `reference`, in the plot and the network; the values refit, the times stay. The network reads either from
   * what it recorded: a new basis through what its scene then reads, a new reference as each element's value there. A reference
   * is a time the run has recorded, so what it reads there never changes.
   */
  measure(basis = this.basis, reference = this.reference) {
    const moved = reference !== this.reference;
    if (basis === this.basis && !moved) return;
    this.basis = basis; this.reference = reference;
    this.run.changed(moved);
  }
}
