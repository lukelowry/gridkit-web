import { recording } from 'protocol';
import { SolverError, type RunState, type TimeRange } from './solver.js';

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
  /** Reuse the same immutable list across packets to cache its projection. */
  readonly columns: readonly string[];
};

interface Samples {
  /** Absolute recorded row index, including distinct rows at duplicate times. */
  readonly first: number;
  readonly columns: readonly string[];
  readonly times: Float64Array;
  /** Time-major: values[row * columns.length + column]. NaN represents a gap. */
  readonly values: Float64Array;
}
/** What a reply says of the recording when it answered. */
interface Revision {
  /** The rows committed so far. */
  readonly rows: number;
  readonly state: RunState;
  readonly range: TimeRange | null;
}
export interface RowsReply extends Revision { readonly samples: Samples }

/** A file: a link the browser downloads itself, or its bytes as parts. */
export type ArtifactHeader = { readonly href?: string } | null;

/** Leave room for the page metadata accompanying the first list of columns. */
export function recordingFits(columns: number, headerBytes: number) {
  return 8 * (columns + 1) <= recording.maxRowBytes && headerBytes + 512 <= recording.maxHeaderBytes;
}

/** Maximum payload of a local row query. */
export const maxReadBytes = 16 << 20;
const checkedColumns = new WeakSet<readonly string[]>();
/** Validate the query and bound the number of rows before allocating. */
export function checkRows(query: RowsQuery) {
  const { columns, from = 0, at, count = 0, maxBytes } = query;
  if (at !== undefined && (query.from !== undefined || query.wait !== undefined))
    throw new SolverError('invalid', 'A time read cannot also specify a row or wait.');
  if (!Array.isArray(columns) || !columns.length ||
      (query.wait !== undefined && typeof query.wait !== 'boolean') || !Number.isSafeInteger(from) || from < 0 || (at !== undefined && !Number.isFinite(at)) || !Number.isSafeInteger(count) || count < 0
    || !Number.isInteger(maxBytes) || maxBytes <= 0 || maxBytes > maxReadBytes) throw new SolverError('invalid', 'Invalid read.');
  if (!checkedColumns.has(columns)) {
    if (columns.some(name => typeof name !== 'string')) throw new SolverError('invalid', 'Invalid read.');
    checkedColumns.add(columns);
  }
  const capacity = Math.min(Math.floor(maxBytes / (8 * (1 + columns.length))), count || Infinity);
  if (!capacity) throw new SolverError('invalid', 'The budget cannot fit a complete row.');
  return { from, at, capacity };
}
