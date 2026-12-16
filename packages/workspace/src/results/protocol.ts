import type { ComparisonPlan, Tolerance } from './compare.js';
import type { Basis } from '../domain/measure.js';
import type { bandNames } from '../plot/plot.js';
import type { DerivedContext } from '../domain/derived.js';

/** A row of the run: the last at or before a time, or a row by its place in the run, read once the run has it. */
export type RowOf = { readonly at: number } | { readonly row: number };
/** Where a measure reads its reference: at `reference`, or the run's first row. */
export const referenceRow = (reference: number | null): RowOf => reference === null ? { row: 0 } : { at: reference };

/**
 * What the page asks of a run's results worker, each answered once by its id: its run's port, each feed of it by number, values in
 * a row, and the frequencies of `angles` derived once the run has ended.
 */
export type ResultsCommand =
  | { kind: 'open'; port: MessagePort; packetBytes: number; derived: DerivedContext }
  | { kind: 'derive'; angles: readonly string[] }
  | { kind: 'follow'; source: string; feed: number; followed: readonly Followed[] }
  | { kind: 'share'; port: MessagePort }
  | { kind: 'compare'; feed: number; port: MessagePort; plan: ComparisonPlan; tolerance: Tolerance; source: string | null }
  | { kind: 'violations'; source: string; tolerance: Tolerance }
  | { kind: 'release'; source: string }
  | { kind: 'next'; feed: number }
  | { kind: 'stop'; feed: number }
  | { kind: 'tableValues'; source: string; columns?: readonly (string | null)[]; row: RowOf }
  | { kind: 'values'; source: string; columns: readonly (string | null)[]; row: RowOf };
/** Each command, and the last word: the worker lets the run's port go, and ends. */
export type ResultsMessage = (ResultsCommand & { id: number }) | { kind: 'close' };
export interface ResultsReply {
  id: number;
  value?: unknown;
  error?: { name: string; message: string; code?: string; reason?: string; path?: string; steps?: readonly (number | string)[] };
}

/**
 * What a recording reads of the run, and how it writes each row of `table`: one column's value as `field`, as the run records
 * it, or nothing where the row records none; or a group's columns as their least, greatest and mean, each the field `fields`
 * names. Each of a group's columns reads as `basis`: as it is, or a change from its value in the `reference` row. A view
 * measures a value's change itself, from the value it holds at the reference.
 */
export type Plan =
  | { readonly kind: 'value'; readonly table: string; readonly field: string; readonly columns: readonly (string | null)[] }
  | { readonly kind: 'band'; readonly table: string; readonly fields: ReturnType<typeof bandNames>;
      readonly groups: readonly (readonly string[])[]; readonly basis: Basis; readonly reference: RowOf };

export interface Followed { readonly name: string; readonly plan: Plan; readonly from: number }
export interface ResultBatch { readonly bytes: Uint8Array; readonly names: readonly string[]; readonly next: number; readonly through: number }
