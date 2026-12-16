import type { RunState, TimeRange } from './solver.js';

export type RowsWindow = {
  readonly count?: number;
  readonly maxBytes: number;
} & (
  | { readonly from?: number; readonly at?: never; readonly wait?: boolean }
  | { readonly at: number; readonly from?: never; readonly wait?: never }
);

/** A run's results, read through its port. */
export interface ResultReader {
  rows(query: RowsQuery, signal?: AbortSignal): Promise<RowsReply>;
  /** Ends the reader and its port. */
  close(): void;
}

export type RowsQuery = RowsWindow & {
  /** Reuse the immutable list across packets to send its names just once. */
  readonly columns: readonly string[];
};

export interface Samples {
  /** Absolute recorded row index, including distinct rows at duplicate times. */
  readonly first: number;
  readonly columns: readonly string[];
  readonly times: Float64Array;
  /** Time-major: values[row * columns.length + column]. NaN represents a gap. */
  readonly values: Float64Array;
}
/** What a reply says of the recording when it answered. */
export interface Revision {
  /** The rows committed so far. */
  readonly rows: number;
  readonly state: RunState;
  readonly range: TimeRange | null;
}
export interface RowsReply extends Revision { readonly samples: Samples }
