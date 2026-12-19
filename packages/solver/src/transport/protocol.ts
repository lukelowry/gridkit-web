import type { RowsWindow } from '../results.js';
import type { SolverFile } from 'formats';
import type { ArtifactName, Failure, RunId, RunState, TimeRange } from '../solver.js';

// The one protocol every implementation speaks: the page commands its solver's worker, which says what each run does and asks for
// the files it lacks; a reader asks through a port of its own, and hears a header, then the numbers or bytes it asked for, moved
// rather than copied.

/** What a solver says of a run each time it changes. */
export interface RunStatus {
  readonly state: RunState | 'receiving' | 'reconnecting';
  readonly rows: number;
  readonly range: TimeRange | null;
  readonly error?: Failure;
}

/**
 * What the page asks of its solver's worker, each answered once. `open` is answered with the engine's versions and model
 * metadata; `start` once the run is taken or refused; `give` hands over a file the worker said it needs, or why the page cannot.
 */
export type Command =
  | { readonly op: 'open'; readonly options: unknown }
  | { readonly op: 'start'; readonly run: RunId; readonly solver: SolverFile }
  | { readonly op: 'give'; readonly run: RunId; readonly name: string; readonly file: Blob }
  | { readonly op: 'give'; readonly run: RunId; readonly name: string; readonly error: Failure }
  | { readonly op: 'cancel' | 'release'; readonly run: RunId }
  | { readonly op: 'results'; readonly run: RunId; readonly port: MessagePort };
/**
 * What the worker says to the page unasked: a file a starting run names that the solver does not hold, and each run's statuses
 * as they change, or why it can no longer say. A solver whose operator must allow this browser first says the code it asks them
 * about.
 */
export type Event =
  | { readonly kind: 'need'; readonly run: RunId; readonly name: string }
  | { readonly kind: 'status'; readonly run: RunId; readonly status: RunStatus }
  | { readonly kind: 'lost'; readonly run: RunId; readonly error: Failure }
  | { readonly kind: 'approval'; readonly code: string };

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
