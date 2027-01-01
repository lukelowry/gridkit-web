import type { SolverFile } from 'formats';

/** What an output is of, as GridKit names it: the case's model, which is the run's recording, or the solver, which is IDA's own. */
export type Source = 'model' | 'solver';
/**
 * What an output records, as GridKit's binary format lists it. A row holds time, then a block for each variable of each entry in turn:
 * a value for each of the entry's `ids`. The engine orders the ids, so a partition can change them.
 */
export type RecordedFields = readonly { readonly class: string; readonly variables: readonly string[]; readonly ids: readonly string[] }[];
/**
 * What IDA says of its solve: a column for each of GridKit's names, and `t`, with a row for each time it starts, finds its initial
 * conditions, accepts a step or fails. Its counters and timers add up over the whole solve. An event takes `t` back to where it is.
 */
export type SolverOutput = Readonly<Record<string, Float64Array<ArrayBuffer>>>;
/** What its `call` says a row is of: IDA starting, its initial conditions, or a step. */
export const calls = { restart: 0, initialization: 1, solve: 2 } as const;
/** The files a solver file names, by the name it gives each. */
export type Files = Readonly<Record<string, Blob>>;
/** What went wrong: a code to act on, and a message to show. */
export interface Failure { readonly code: string; readonly message: string }

/**
 * What an engine reports as it runs: what each output records, its whole rows of [time, values…], its log a line at a time, and that
 * it ended.
 */
export type EngineEvent =
  | { readonly kind: 'fields'; readonly source: Source; readonly fields: RecordedFields }
  | { readonly kind: 'rows'; readonly source: Source; readonly rows: Float64Array<ArrayBuffer> }
  | { readonly kind: 'log'; readonly text: string }
  | { readonly kind: 'end'; readonly error?: Failure };

/** All a solver has to be. Storage, tiles, frequencies and downloads are the same for each. */
export interface Engine {
  run(solver: SolverFile, files: Files, report: (event: EngineEvent) => void): { stop(): void };
}

/**
 * A run's failure. Its codes: invalid, unavailable, missing (a file its site no longer has), storage, output (a recording that cannot be trusted), simulation (what the engine
 * says) and internal.
 */
export class SolverError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = 'SolverError'; }
}
export function failureOf(cause: unknown, fallback = 'internal'): Failure {
  const { code, message } = (cause ?? {}) as { code?: unknown; message?: unknown };
  return { code: typeof code === 'string' ? code : fallback, message: typeof message === 'string' && message ? message : String(cause) };
}
