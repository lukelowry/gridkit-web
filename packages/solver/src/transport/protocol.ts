import type { SolverFile } from 'formats';
import type { Failure, RunId, RunState, TimeRange } from '../solver.js';

// Solver commands and progress share one connection. Each results port has its own lifetime.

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
 * as they change, or why it can no longer say.
 */
export type Event =
  | { readonly kind: 'need'; readonly run: RunId; readonly name: string }
  | { readonly kind: 'status'; readonly run: RunId; readonly status: RunStatus }
  | { readonly kind: 'lost'; readonly run: RunId; readonly error: Failure };
