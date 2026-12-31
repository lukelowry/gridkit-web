import type { Columns } from './columns.js';

export type Extent = readonly [number, number];
export type Basis = 'value' | 'change' | 'percent';
/** A row of the run: the last at or before a time, or a row by its place, read once the run has it. */
export type RowOf = { readonly at: number } | { readonly row: number };
/** Where a measure reads its reference: at `reference`, or in the run's first row. */
export const referenceRow = (reference: number | null): RowOf => reference === null ? { row: 0 } : { at: reference };
/** Asks the bounds of a measured signal across elements, at a time or over a span of rows. */
export interface ExtentQuery {
  readonly columns: Int32Array;
  readonly basis: Basis;
  readonly reference: RowOf;
  readonly magnitude: boolean;
  readonly window: { readonly at: number } | { readonly from: number; readonly count: number };
}

/** What a value is less, then times, as `basis` from `reference`. A zero reference has no percent. */
export const affine = (basis: Basis, reference: number) => basis === 'change' ? { offset: reference, scale: 1 }
  : basis === 'percent' ? reference ? { offset: reference, scale: 100 / Math.abs(reference) } : { offset: NaN, scale: 1 } : { offset: 0, scale: 1 };

/** One row's values. A row the run ends without reads as gaps. */
export function valuesAt(run: Columns, columns: Int32Array, row: RowOf, signal: AbortSignal): Promise<Float64Array> {
  const gaps = () => new Float64Array(columns.length).fill(NaN), { extent } = run.rows;
  if ('at' in row && !extent.rows) return Promise.resolve(gaps());
  const first = 'at' in row ? run.rows.rowAt(extent, row.at) : row.row;
  return run.until(async ended => {
    const { values } = await run.read(first, 1, columns);
    return values.length ? values.slice() : ended ? gaps() : null;
  }, signal);
}

/** How to read each column as `basis`; null reads it as it is. */
export async function measured(run: Columns, columns: Int32Array, basis: Basis, reference: RowOf, signal: AbortSignal) {
  if (basis === 'value') return null;
  const each = Array.from(await valuesAt(run, columns, reference, signal), value => affine(basis, value));
  return (value: number, column: number) => (value - each[column]!.offset) * each[column]!.scale;
}

export async function extentOf(run: Columns, { columns, basis, reference, magnitude, window }: ExtentQuery, signal: AbortSignal): Promise<Extent | null> {
  const measure = await measured(run, columns, basis, reference, signal), width = columns.length, { rows } = run;
  const first = 'at' in window ? rows.rowAt(rows.extent, window.at) : window.from, total = 'at' in window ? 1 : window.count;
  let low = Infinity, high = -Infinity;
  for (let done = 0; done < total;) {
    const { times, values } = await run.read(first + done, total - done, columns);
    signal.throwIfAborted();
    if (!times.length) break;
    for (let i = 0; i < values.length; i++) {
      let value = measure ? measure(values[i]!, i % width) : values[i]!;
      if (!Number.isFinite(value)) continue;
      if (magnitude) value = Math.abs(value);
      low = Math.min(low, value); high = Math.max(high, value);
    }
    done += times.length;
  }
  return low <= high ? [low, high] : null;
}
