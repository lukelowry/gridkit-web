import type { ArtifactName } from '../solver.js';
import type { RowsQuery } from '../results.js';
import type { FrequencyInputs } from './derived.js';

export type Basis = 'value' | 'change' | 'percent';

/** A zero reference has no percent. */
export function affine(basis: Basis, reference: number) {
  if (basis === 'change') return { offset: reference, scale: 1 };
  if (basis === 'percent') return reference ? { offset: reference, scale: 100 / Math.abs(reference) } : { offset: NaN, scale: 1 };
  return { offset: 0, scale: 1 };
}
/** A row of the run: the last at or before a time, or a row by its place in the run, read once the run has it. */
export type RowOf = { readonly at: number } | { readonly row: number };
/** Where a measure reads its reference: at `reference`, or the run's first row. */
export const referenceRow = (reference: number | null): RowOf => reference === null ? { row: 0 } : { at: reference };

/** Bounds of one measured signal across elements, for one instant or a span of recorded rows. */
export interface ExtentQuery {
  readonly columns: readonly string[];
  readonly basis: Basis;
  readonly reference: RowOf;
  readonly magnitude: boolean;
  readonly window: { readonly at: number } | { readonly from: number; readonly count: number };
}

/** Queries over a port to the solver worker. Only rendered patches and requested values leave that worker. */
export type ResultsCommand =
  | { kind: 'rows'; query: RowsQuery }
  | { kind: 'artifact'; name: ArtifactName }
  | { kind: 'chunk' }
  | { kind: 'open'; packetBytes: number; derived: FrequencyInputs }
  | { kind: 'follow'; followed: readonly Followed[] }
  | { kind: 'next' | 'stop' }
  | { kind: 'tableValues'; columns?: readonly (string | null)[]; row: RowOf }
  | { kind: 'extent'; query: ExtentQuery }
  | { kind: 'values'; columns: readonly (string | null)[]; row: RowOf }
  | { kind: 'close' };

/**
 * What a recording reads of the run, and how it writes each row of `table`: one column's value as `field`, as the run records
 * it, or nothing where the row records none; or a group's columns as their least, greatest and mean, each the field `fields`
 * names. Each of a group's columns reads as `basis`: as it is, or a change from its value in the `reference` row. A view
 * measures a value's change itself, from the value it holds at the reference.
 */
export type Plan =
  | { readonly kind: 'value'; readonly table: string; readonly field: string; readonly columns: readonly (string | null)[] }
  | { readonly kind: 'band'; readonly table: string; readonly fields: { readonly least: string; readonly greatest: string; readonly mean: string };
      readonly groups: readonly (readonly string[])[]; readonly basis: Basis; readonly reference: RowOf };

export interface Followed { readonly name: string; readonly plan: Plan; readonly from: number }
export interface ResultBatch { readonly bytes: Uint8Array; readonly names: readonly string[]; readonly next: number; readonly through: number }
