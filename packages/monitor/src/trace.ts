import { deviates, fieldOf, measureUnit, percentable, sampledField, signalLabel } from 'case';
import { outputIds } from 'formats';
import { categorical, linearCurve, monitoredNext, time, type Mapping } from 'mapping';
import { isRecorded, isStep, overlap, type Band, type Quantity, type Recordable } from 'run';
import { derivedOutput, recordedField, type Basis } from 'solver';
import type { Command, MenuItem } from 'ui';
import * as z from 'zod';
import type { MonitorOptions } from './options.js';

/** What the plot traces: `y` as `basis` measures it, against time or `x` of the same elements, colored by `color`. A null axis is time. */
export interface Trace<Read extends Recordable = Quantity> {
  readonly x: Read | null;
  readonly y: Read | null;
  readonly color: Read | null;
  readonly basis: Basis;
}
/** One chosen, of outputs that a run may have yet to record. */
export type Chosen = Trace<Recordable>;
/** A trace by its outputs' keys, which hold in every run of a case. One without a `y` or `x` is of the usual output. */
export interface TraceKeys { readonly x: string | null; readonly y: string | null; readonly color: string | null; readonly basis: Basis }
export const usual: TraceKeys = { x: null, y: null, color: null, basis: 'value' };
const key = z.string().nullable();
/** Those as they are kept. */
export const traceSchema: z.ZodType<TraceKeys> = z.object({ x: key, y: key, color: key, basis: z.enum(['value', 'change', 'percent']) });
export const keysOf = ({ x, y, color, basis }: Chosen): TraceKeys => ({ x: x?.key ?? null, y: y?.key ?? null, color: color?.key ?? null, basis });

/** `keys`' trace where `outputs` hold them, else bus voltage magnitude, else the first that is recorded, over time. */
export function traceOf(keys: TraceKeys, outputs: readonly Recordable[]): Chosen {
  const find = (key: string | null) => outputs.find(output => output.key === key) ?? null, x = find(keys.x);
  function first() {
    const recorded = outputs.filter(isRecorded), known = recorded.length ? recorded : outputs.filter(output => !isStep(output));
    return known.find(({ output, scope }) => output === outputIds.voltage && scope === 'Bus') ?? known[0] ?? null;
  }
  const y = x && keys.y === null ? null : find(keys.y) ?? first();
  return settled({ x: x && y && !overlap(x, y) ? null : x, y, color: find(keys.color), basis: keys.basis });
}
/**
 * `trace` without a color its lines have none of, or a measure its quantity has none of: an angle's percent reads as its change, and
 * a value of IDA's steps only as itself.
 */
function settled(trace: Chosen): Chosen {
  const { y, color, basis } = trace;
  return { ...trace, color: color && canColor(trace, color) ? color : null,
    basis: !y || isStep(y) ? 'value' : basis === 'percent' && !percentable(y.output, y.unit) ? 'change' : basis };
}
/** `trace` as the run recorded it; null until it has recorded what is along both axes. Lines draw without a color it has not. */
export function recordedOf({ x, y, color, basis }: Chosen): Trace | null {
  if (!x && !y || x && !isRecorded(x) || y && !isRecorded(y)) return null;
  return { x, y, color: color && isRecorded(color) ? color : null, basis };
}
/** Whether an element the plot draws records `color` too. */
export function canColor({ x, y }: Pick<Chosen, 'x' | 'y'>, color: Recordable) {
  const drawn = [x, y].filter(axis => axis !== null);
  return drawn.length > 0 && overlap(color, ...drawn);
}
/**
 * `trace` with other quantities or another measure; null where it cannot be. The plot's signal decides: a quantity across it stays
 * where the two share elements. Moving time to one axis moves a single quantity to the other.
 */
export function traced(trace: Chosen, change: Partial<Chosen>): Chosen | null {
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
export interface Scale { readonly quantity: Recordable | null; readonly basis: Basis }
/** What a scale's limits and colors are kept by: the same wherever its quantity is drawn, and apart for each measure of it. */
export const scaleKey = ({ quantity, basis }: Scale) => quantity ? basis + ':' + quantity.key : time;
/** The signal a scale reads. */
export const scaleField = ({ quantity, basis }: Scale) => quantity ? fieldOf({ output: sampledField(quantity.output), basis }) : time;
/** What colors the trace; null where each series has a color of its own. */
export function colorScale({ x, y, color, basis }: Chosen, by: MonitorOptions['colorBy']): Scale | null {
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

/** An output's name, with its class where others of `outputs` have that name. */
export function outputLabel(outputs: readonly Recordable[], { output, scope, unit }: Recordable, basis: Basis = 'value') {
  const name = signalLabel(output, measureUnit(unit, basis));
  return outputs.some(other => other.output === output && other.scope !== scope) ? scope + ' ' + name : name;
}

/** What the plot maps signals to. */
export const plotted = { y: 'Y', x: 'X', color: 'Color' } as const;
export type Plotted = keyof typeof plotted;
/** What a picker of the plot is marked with, and in its menu a class and an output of it. */
export const plotMark = (property: Plotted, scope?: string, output?: string) => ['plot:' + property, scope, output].filter(part => part !== undefined).join('/');
/** `outputs` by class, as a menu of `property` offers them: grayed where the next run is to record them, and only those it `takes`. */
export function outputMenu(property: Plotted, outputs: readonly Recordable[], chosen: Recordable | null, { takes, later, choose }: {
  takes(output: Recordable): boolean; later(output: Recordable): boolean; choose(output: Recordable): void;
}): MenuItem[] {
  const groups = new Map<string, Command[]>();
  for (const each of outputs) {
    const { scope, output, unit, label } = each, derived = derivedOutput(output), name = derived ? 'Derived' : scope, muted = later(each);
    (groups.get(name) ?? groups.set(name, []).get(name)!).push({
      label: derived?.label ?? output, detail: unit, description: [derived?.calculation ?? label, muted && monitoredNext([output])].filter(Boolean).join('\n'),
      checked: chosen === each, disabled: !takes(each), muted, mark: plotMark(property, scope, output), run: () => choose(each),
    });
  }
  return Array.from(groups, ([label, items]) => ({ label, count: items.length, selected: items.some(({ checked }) => checked),
    disabled: items.every(({ disabled }) => disabled), groups: [items], mark: plotMark(property, label) }));
}
