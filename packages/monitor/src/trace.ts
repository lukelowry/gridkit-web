import { deviates, fieldOf, measureUnit, percentable, sampledField, signalLabel } from 'case';
import { outputIds } from 'formats';
import { categorical, linearCurve, time, type Mapping } from 'mapping';
import { overlap, type Band, type Quantity } from 'run';
import { derivedOutput, recordedField, type Basis } from 'solver';
import type { Command, MenuItem } from 'ui';
import type { MonitorOptions } from './options.js';

/** What the plot traces: `y` as `basis` measures it, against time or `x` of the same elements, colored by `color`. A null axis is time. */
export interface Trace {
  readonly x: Quantity | null;
  readonly y: Quantity | null;
  readonly color: Quantity | null;
  readonly basis: Basis;
}
/** A trace by its quantities' keys, which every run that records them can restore. */
export interface TraceKeys { readonly x: string | null; readonly y: string | null; readonly color: string | null; readonly basis: Basis }
export const keysOf = ({ x, y, color, basis }: Trace): TraceKeys => ({ x: x?.key ?? null, y: y?.key ?? null, color: color?.key ?? null, basis });

/** `keys`' trace where `quantities` hold them, else bus voltage magnitude, else the first of them, over time. */
export function traceOf(keys: TraceKeys, quantities: readonly Quantity[]): Trace {
  const find = (key: string | null) => quantities.find(quantity => quantity.key === key) ?? null, x = find(keys.x);
  const usual = () => quantities.find(({ output, scope }) => output === outputIds.voltage && scope === 'Bus') ?? quantities[0] ?? null;
  const y = x && keys.y === null ? null : find(keys.y) ?? usual();
  return settled({ x: x && y && !overlap(x, y) ? null : x, y, color: find(keys.color), basis: keys.basis });
}
/** `trace` without a color its lines have none of, or a measure its quantity has none of: an angle's percent reads as its change. */
function settled(trace: Trace): Trace {
  const { y, color, basis } = trace;
  return { ...trace, color: color && canColor(trace, color) ? color : null,
    basis: !y ? 'value' : basis === 'percent' && !percentable(y.output, y.unit) ? 'change' : basis };
}
/** Whether an element the plot draws records `color` too. */
export function canColor({ x, y }: Pick<Trace, 'x' | 'y'>, color: Quantity) {
  const drawn = [x, y].filter(axis => axis !== null);
  return drawn.length > 0 && overlap(color, ...drawn);
}
/**
 * `trace` with other quantities or another measure; null where it cannot be. The plot's signal decides: a quantity across it stays
 * where the two share elements. Moving time to one axis moves a single quantity to the other.
 */
export function traced(trace: Trace, change: Partial<Trace>): Trace | null {
  const next = { ...trace, ...change };
  if (!next.x && !next.y) {
    if (change.x === undefined) next.x = trace.y;
    else if (change.y === undefined) next.y = trace.x;
    if (!next.x && !next.y) return null;
  }
  if (next.x && next.y && !overlap(next.x, next.y)) {
    if (change.x !== undefined) return null;
    next.x = null;
  }
  return change.color && !canColor(next, change.color) ? null : settled(next);
}

/** Above this many series, a plot over time draws their range and mean unless told otherwise. */
export const individualLimit = 1024;
/** What `display` comes to for a trace: only series over time group, and only values that each draw a line fill to zero. */
export function displayOf({ x, y, color, basis }: Trace, display: MonitorOptions['display']) {
  const canGroup = !x && !!y && !color, grouped = canGroup && (display === 'range' || display === 'auto' && y.count > individualLimit);
  return { canGroup, grouped, canFillToZero: !x && !!y && !grouped && basis === 'value' };
}
/** The band that draws `trace` grouped by `by`. A nominal frequency can be added after its deviations are reduced, but not before a percent. */
export function bandOf({ y, basis }: Trace, by: Band['by'], quantities: readonly Quantity[]): Band {
  const recorded = recordedField(y!.output);
  return { by, basis, quantity: recorded === y!.output || basis === 'percent' ? y! : quantities.find(({ output }) => output === recorded)! };
}

/** What an axis or a color scales: a quantity as a measure of it, or time without one. */
export interface Scale { readonly quantity: Quantity | null; readonly basis: Basis }
/** What a scale's limits and colors are kept by: the same wherever its quantity is drawn, and apart for each measure of it. */
export const scaleKey = ({ quantity, basis }: Scale) => quantity ? basis + ':' + quantity.key : time;
/** The signal a scale reads. */
export const scaleField = ({ quantity, basis }: Scale) => quantity ? fieldOf({ output: sampledField(quantity.output), basis }) : time;
/** What colors the trace; null where each series has a color of its own. */
export function colorScale({ x, y, color, basis }: Trace, by: MonitorOptions['colorBy']): Scale | null {
  if (color) return { quantity: color, basis: 'value' };
  if (by === 'series') return null;
  return by === 'value' && y ? { quantity: y, basis } : { quantity: by === 'x' ? x : null, basis: 'value' };
}
/** The colors of `scale`, or of the series, whose first is `first`: its own, else the palette chosen, else the shared one of its kind. */
export function colorMapping(scale: Scale | null, { palette, colors }: MonitorOptions, first: string): Extract<Mapping, { kind: 'series' | 'colormap' }> {
  if (!scale) return { kind: 'series', palette: palette ?? { kind: 'categorical', colors: [first, ...series] } };
  const own = colors?.[scaleKey(scale)], { quantity, basis } = scale;
  const signed = !!quantity && deviates({ output: quantity.output, basis });
  return { kind: 'colormap', field: scaleField(scale), magnitude: false,
    ...own ? { palette: own.colormap, curve: own.curve }
      : { palette: palette && !categorical(palette) ? palette : signed ? 'diverging' : 'sequential', curve: linearCurve([0, 1], 'all', signed ? 0 : null) } };
}
const series = ['#0072b2', '#009e73', '#d55e00', '#cc79a7', '#56b4e9', '#e69f00', '#6c6c6c'];

/** A quantity's name, with its class where others record an output of that name. */
export function quantityLabel(quantities: readonly Quantity[], { output, scope, unit }: Quantity, basis: Basis = 'value') {
  const name = signalLabel(output, measureUnit(unit, basis));
  return quantities.some(other => other.output === output && other.scope !== scope) ? scope + ' ' + name : name;
}
/** What a plot of `trace` is called. */
export function traceTitle({ x, y, basis }: Trace, quantities: readonly Quantity[]) {
  if (!x && !y) return 'Results';
  const vertical = y ? quantityLabel(quantities, y, basis) : 'Time';
  return x ? vertical + ' vs ' + quantityLabel(quantities, x) : vertical;
}

/** What the plot menu's groups are marked with, by class, and its choices, by class and output. */
export const signalMark = (scope: string, output?: string) => 'results:' + scope + (output === undefined ? '' : '/' + output);
/** The quantities to plot, by class. */
export function signalMenu(quantities: readonly Quantity[], { x, y }: Trace, choose: (y: Quantity | null) => void): MenuItem[] {
  const groups = new Map<string, Command[]>();
  for (const quantity of quantities) {
    const { scope, output, unit, label } = quantity, derived = derivedOutput(output), name = derived ? 'Derived' : scope;
    (groups.get(name) ?? groups.set(name, []).get(name)!).push({
      label: derived?.label ?? output, detail: unit, description: derived?.calculation ?? label, checked: y === quantity,
      mark: signalMark(scope, output), run: () => choose(quantity),
    });
  }
  return [...x ? [{ label: 'Time', checked: !y, run: () => choose(null) }] : [],
    ...Array.from(groups, ([label, items]) => ({ label, count: items.length, selected: items.some(item => item.checked), groups: [items], mark: signalMark(label) }))];
}
