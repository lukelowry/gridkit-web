import type { Revision, RowsQuery, RowsWindow } from '../results.js';
import type { SolverFile } from '../solver.js';
import { SolverError, type ArtifactName, type Failure, type RunId, type RunState, type TimeRange } from '../solver.js';

// The one protocol every implementation speaks: the page commands its solver's worker, which says what each run does and asks for
// the files it lacks; a reader asks through a port of its own, and hears a header, then the numbers or bytes it asked for, moved
// rather than copied.

/** What a solver says of a run each time it changes. */
export interface RunStatus {
  readonly sequence: number;
  readonly state: RunState;
  readonly rows: number;
  readonly range: TimeRange | null;
  readonly error?: Failure;
}

/**
 * The page to its solver's worker; each command is answered once, by its id. `start` is answered once the run is taken or refused;
 * `give` hands over a file the worker said it needs, or why the page cannot.
 */
export type Selection =
  | { readonly op: 'loadCase'; readonly model: string }
  | { readonly op: 'loadState'; readonly model: string; readonly state: string };

export type Command =
  | { readonly id: number; readonly op: 'open'; readonly options: unknown }
  | (Selection & { readonly id: number; readonly request: string })
  | { readonly id: number; readonly op: 'start'; readonly run: RunId; readonly solver: SolverFile }
  | { readonly id: number; readonly op: 'give'; readonly run: RunId; readonly name: string; readonly file: Blob }
  | { readonly id: number; readonly op: 'give'; readonly run: RunId; readonly name: string; readonly error: Failure }
  | { readonly id: number; readonly op: 'cancel'; readonly run: RunId }
  | { readonly id: number; readonly op: 'results'; readonly run: RunId; readonly port: MessagePort };
/**
 * The worker to the page: each command's answer, a file a starting run names that the solver does not hold, and each run's
 * statuses as they change, or why it can no longer say. An open solver returns the engine's versions and model metadata.
 */
export type Event =
  | { readonly kind: 'answer'; readonly id: number; readonly error?: Failure; readonly info?: unknown }
  | { readonly kind: 'need'; readonly run: RunId; readonly name: string }
  | { readonly kind: 'status'; readonly run: RunId; readonly status: RunStatus }
  | { readonly kind: 'lost'; readonly run: RunId; readonly error: Failure };

/** A reader to its run, through its port: a question, the next part of an answer, or no more of one. */
export type Ask =
  | { readonly id: number; readonly op: 'rows'; readonly query: RowsWindow & { readonly columns: readonly string[] | null } }
  | { readonly id: number; readonly op: 'artifact'; readonly name: ArtifactName }
  | { readonly id: number; readonly op: 'next' }
  | { readonly id: number; readonly op: 'abort' }
  | { readonly op: 'close' };
/**
 * The run to its reader: an answer's header, with its parts where they are at hand, else `more` and a part each time the reader
 * asks for the next, until the end.
 */
export type Answer =
  | { readonly id: number; readonly header: unknown; readonly parts: readonly ArrayBuffer[]; readonly more: boolean }
  | { readonly id: number; readonly part: ArrayBuffer }
  | { readonly id: number; readonly end: true }
  | { readonly id: number; readonly error: Failure };

/** An answer as an implementation gives it: its header, and its parts, at hand or made as they are asked for. */
export interface Reply<H> { readonly header: H; readonly parts: readonly ArrayBuffer[] | AsyncIterable<ArrayBuffer> }

/** `count` rows from `first`: one part, their times then their time-major values. */
export interface SampleWindow extends Revision { readonly first: number; readonly count: number }
/** A file: a link the browser downloads itself, or its bytes as parts. */
export interface ArtifactHeader { readonly href?: string }

/** The solver service's limit on a read's numbers (api.go's maxReadBytes), which every solver keeps. */
export const maxReadBytes = 16 << 20;
/**
 * A rows query, refused as the solver service refuses it, before any solver reads or sends it; its columns are judged by name where
 * the recording is. Says where it reads from, and how many rows its budget holds.
 */
export function checkRows(query: RowsQuery) {
  const { columns, from = 0, at, count = 0, maxBytes } = query;
  if (at !== undefined && (query.from !== undefined || query.wait !== undefined))
    throw new SolverError('invalid', 'A time read cannot also specify a row or wait.');
  if (!Array.isArray(columns) || !columns.length || columns.some(name => typeof name !== 'string') ||
      (query.wait !== undefined && typeof query.wait !== 'boolean') || !Number.isSafeInteger(from) || from < 0 || (at !== undefined && !Number.isFinite(at)) || !Number.isSafeInteger(count) || count < 0
    || !Number.isInteger(maxBytes) || maxBytes <= 0 || maxBytes > maxReadBytes) throw new SolverError('invalid', 'Invalid read.');
  const capacity = Math.min(Math.floor(maxBytes / (8 * (1 + columns.length))), count || Infinity);
  if (!capacity) throw new SolverError('invalid', 'The budget cannot fit a complete row.');
  return { from, at, capacity };
}
