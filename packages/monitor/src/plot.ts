import { elementLabel, measureUnit, recordingName, refOf, sameReference } from 'case';
import type { ElementRef } from 'formats';
import type { Hit, Row, Sample } from 'latkit';
import { columnOf, stepsName, type HeldBand, type Quantity, type Recordable, type StepOutput } from 'run';
import { derivedOutput, type Basis, type TimeRange } from 'solver';
import type { Trace } from './trace.js';

/** What is drawn of a run's recording: a trace whose every sample is recorded, each element a line of its case table or each group a band. */
export interface ElementPlot extends Trace {
  readonly band: HeldBand | null;
  /** The case's nominal frequency. */
  readonly baseHz: number;
  /** The times the run was asked for, which a color in time spans from its first sample on. */
  readonly timeline: TimeRange;
}
/** What is drawn of IDA's steps: one of GridKit's values of each, as a line against time. */
export interface StepPlot extends Trace<StepOutput> { readonly x: null; readonly y: StepOutput; readonly color: null }
/** What is drawn of a run. */
export type Plot = ElementPlot | StepPlot;
export const stepped = (plot: Plot): plot is StepPlot => !('band' in plot);

export const quantityOf = ({ x, y }: Pick<Trace, 'x' | 'y'>) => (y ?? x)!;
/** The table of the recording whose rows it draws. */
export const tableOfPlot = (plot: ElementPlot) => plot.band?.table ?? quantityOf(plot).scope;
const drawn = (plot: ElementPlot, row: Row | null): row is Row => row?.data === recordingName && row.table === tableOfPlot(plot);

/** `ref`'s element, where a line of its own is drawn. */
export function elementOf(plot: ElementPlot, ref: ElementRef | null) {
  const quantity = quantityOf(plot);
  return ref && !plot.band && columnOf(quantity, ref) >= 0 ? quantity.table.element(ref) : undefined;
}
/** The row that draws `ref`'s element. */
export function rowOf(plot: ElementPlot, ref: ElementRef | null): Row | null {
  const element = elementOf(plot, ref);
  return element ? { data: recordingName, table: tableOfPlot(plot), id: element.ref.id } : null;
}
export const elementAt = (plot: ElementPlot, row: Row | null) => drawn(plot, row) ? elementOf(plot, refOf(row)) : undefined;
export const groupAt = (plot: ElementPlot, row: Row | null) => drawn(plot, row) ? plot.band?.groups.find(({ id }) => id === row.id) : undefined;

const nameOf = (output: string) => derivedOutput(output)?.label ?? output;
const unitOf = ({ x, y, basis }: Plot) => measureUnit((y ?? x)!.unit, basis);
const titled = (name: string, unit: string) => unit ? `${name} (${unit})` : name;
const titleOf = (output: Recordable | null, basis: Basis) =>
  output ? titled(derivedOutput(output.output)?.label ?? `${output.scope} ${output.output}`, measureUnit(output.unit, basis)) : titled('Time', 's');
/** What each axis of `plot` is titled: a class and an output of it, and the unit of its values. */
export const titlesOf = ({ x, y, basis }: Plot) => ({ x: titleOf(x, 'value'), y: titleOf(y, basis) });
/** What the axes and lines of `plot` show, in words. */
export function describe(plot: Plot | null) {
  if (!plot) return 'Simulation plot';
  const { x, y } = plot;
  return x ? `${y ? titled(nameOf(y.output), unitOf(plot)) : titled('Time', 's')} against ${titled(nameOf(x.output), x.unit)}`
    : titled(y!.label + ' plot', unitOf(plot)) + ', time in seconds';
}

/** What the pointer is on: a series or a group of them, its values there by axis, and when that is. */
interface Readout {
  readonly label: string;
  readonly values: readonly string[];
  readonly at: string;
  /** The recording's row it reads, unless it stands for several. */
  readonly row: number | undefined;
}
/** Reads `hit`, or names `hovered`, which can be hovered elsewhere. */
export function readoutOf(plot: Plot, hovered: ElementRef | null, hit: Hit | null): Readout | null {
  if (stepped(plot)) {
    const sample = hit?.row.data === stepsName ? hit.sample : undefined, { output, unit } = plot.y;
    return sample ? { label: output, values: [reading('', sample.value, unit)], at: sampleTime(sample), row: undefined } : null;
  }
  const element = elementOf(plot, hovered), group = groupAt(plot, hit?.row ?? null);
  if (!element && !group) return null;
  const sample = group || sameReference(elementAt(plot, hit?.row ?? null)?.ref ?? null, hovered) ? hit?.sample : undefined;
  const { x, y } = plot, bound = hit?.mark === 'mean' ? 'mean' : hit?.mark === 'least' ? 'minimum' : 'maximum';
  return {
    label: group ? `${group.label} (${bound})` : elementLabel(element!), at: sampleTime(sample), row: sampleRow(sample),
    values: !sample ? [] : [...x && sample.across !== undefined ? [reading(nameOf(x.output), sample.across, x.unit)] : [],
      ...y ? [reading(x ? nameOf(y.output) : '', sample.value, unitOf(plot))] : []],
  };
}
/** The quantity that colors `plot`, where no axis already reads it. */
export const colorRead = ({ x, y, color, basis }: ElementPlot) => color && color !== x && (color !== y || basis !== 'value') ? color : null;
/** A value of `quantity` in words. */
export const readingOf = ({ output, unit }: Pick<Quantity, 'output' | 'unit'>, value: number) => reading(nameOf(output), value, unit);
const numbers = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 6 });
const reading = (name: string, value: number, unit: string) => [name, numbers.format(value), unit].filter(Boolean).join(' ');

function sampleRow(sample: Sample | undefined) {
  if (!sample || Number(sample.frames) !== 1) return;
  const row = Number(sample.frame);
  return Number.isSafeInteger(row) ? row : undefined;
}
function sampleTime(sample: Sample | undefined) {
  if (!sample) return '';
  const time = sample.at.toFixed(3) + ' s';
  return Number(sample.frames) === 1 ? time : time + ' (' + sample.frames + ' frames)';
}
