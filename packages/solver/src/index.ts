/**
 * @gridkit/solver: runs GridKit's solver files, wherever GridKit runs. A run is a solver file: it names the files it runs, its case
 * and the state it starts from, rather than holding them. A solver keeps the files its last run named and asks for a file only
 * where it does not hold it, so another study of the same case sends its solver file alone. Each run says how it goes, stops when
 * asked, offers its files, and is read through a port of its own. Each implementation is a folder beside this file, and
 * test/conformance.ts holds each to this contract:
 *   ./http  a solver service, followed and read in a worker of its own
 *   ./wasm  GridKit in the page, its runs kept in the origin's private files
 */
import { reader } from './reader.js';

export type TimeRange = readonly [number, number];
/** A run's name, which the page gives it. */
export type RunId = string;

/**
 * A solver file, as GridKit reads one: a study's settings, and the files it runs, each by name under a key ending in `_file`
 * (`system_model_file`, `state_file`). `output_file` is the solver's own: a solver chooses where every file goes.
 */
export type SolverFile = Readonly<Record<string, unknown>>;

/** A file a solver file names. Its name is unique to its content; its bytes are made only when a solver asks for them. */
export interface NamedFile {
  readonly name: string;
  open(): Blob | Promise<Blob>;
}

/** Versions of the solver's GridKit build, by component; empty if unknown. */
export type Engine = Readonly<Record<string, string>>;

export interface Solver {
  readonly engine: Engine;
  /**
   * Runs a solver file and answers at once; what the solver lacks is sent, and the run started, behind it. `files` are the files
   * the solver file names: each is opened only if the solver asks for it.
   */
  start(solver: SolverFile, files: readonly NamedFile[]): Run;
  /** Stops the solver, ending every run it follows and what it holds. */
  close(): void;
}

export interface Run {
  /**
   * The current update first, then each newer one, coalesced, until the run ends; a failure to follow the run ends them with it.
   * Ending the loop stops only watching.
   */
  updates(signal?: AbortSignal): AsyncIterable<RunUpdate>;
  /** Resolves once the solver confirms the run stopped, or a run it had not yet taken is abandoned. */
  cancel(): Promise<void>;
  /** A port of its own to the run's results, for a reader in any thread (see openReader). */
  results(): Promise<MessagePort>;
  /** What the run offers to download, once it has ended. */
  readonly artifacts: Promise<readonly Artifact[]>;
}

/** What a solver says of a run. */
export const runStates = ['running', 'completed', 'cancelled', 'failed'] as const;
export type RunState = typeof runStates[number];
export const isTerminal = (state: string) => state === 'completed' || state === 'cancelled' || state === 'failed';

/** What went wrong, as a solver says it: a code to act on, and a message to show. */
export interface Failure { readonly code: string; readonly message: string }
/**
 * A solver's failure, wherever it runs. Its codes: invalid, busy, missing (a file a run names that it was not given), expired,
 * unavailable, simulation, output, protocol, and internal; a service may say others.
 */
export class SolverError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = 'SolverError'; }
  /** `cause` as a solver says it. */
  static of(cause: unknown): Failure {
    const { code, message } = (cause ?? {}) as { code?: unknown; message?: unknown };
    return { code: typeof code === 'string' ? code : 'internal', message: typeof message === 'string' ? message : String(cause) };
  }
}

/** What a run has recorded so far, and the times it covers. */
export interface Progress { readonly rows: number; readonly range: TimeRange }
export type RunUpdate =
  | { readonly state: 'preparing' | 'running' | 'cancelled'; readonly progress: Progress | null }
  | { readonly state: 'completed'; readonly progress: Progress }
  | { readonly state: 'failed'; readonly progress: Progress | null; readonly error: Failure };

/** What every run offers to download, and the file each is. */
export const artifactFiles = { results: 'results.csv', log: 'run.log', solver: 'solver.json' } as const;
export type ArtifactName = keyof typeof artifactFiles;
/** A file a run offers: a link the browser downloads itself, or one made as it is written into `output`, which it closes. */
export type Artifact = { readonly name: ArtifactName; readonly file: typeof artifactFiles[ArtifactName] }
  & ({ readonly href: string } | { write(output: WritableStream<Uint8Array>): Promise<void> });

/** A run's results, read through its port. */
export interface ResultReader {
  rows(query: RowsQuery, signal?: AbortSignal): Promise<RowsReply>;
  entries(query: EntriesQuery, signal?: AbortSignal): Promise<EntriesReply>;
  /** Ends the reader and its port. */
  close(): void;
}

export interface RowsQuery {
  readonly columns: readonly string[];
  /** The first row, or `at`: the last at or before a time. */
  readonly from?: number;
  readonly at?: number;
  /** Every Nth row from there. */
  readonly every?: number;
  readonly count?: number;
  /** Hold until the recording passes `from`, or the run ends. */
  readonly wait?: boolean;
  /** The largest numeric payload of the reply. */
  readonly maxBytes: number;
}
export interface Samples {
  readonly kind: 'samples';
  /** Absolute recorded row index, including distinct rows at duplicate times. */
  readonly first: number;
  readonly columns: readonly string[];
  readonly times: Float64Array;
  /** Time-major: values[row * columns.length + column]. NaN represents a gap. */
  readonly values: Float64Array;
}
export interface Envelope {
  readonly kind: 'envelope';
  readonly columns: readonly string[];
  readonly starts: Float64Array;
  readonly ends: Float64Array;
  /** Bucket-major within each plane. Paired NaN values mark a bucket containing a gap, which is never bridged. */
  readonly minimum: Float64Array;
  readonly maximum: Float64Array;
}
/** What a reply says of the recording when it answered. */
export interface Revision {
  /** The rows committed so far. */
  readonly rows: number;
  readonly state: RunState;
  readonly range: TimeRange | null;
}
export interface RowsReply extends Revision { readonly samples: Samples }

/**
 * Entries of one level of detail, by absolute index: rows at level 0, and above it buckets of 8^level rows, each the least and
 * greatest of its rows. Above level 0, whole buckets only: latkit reads the rows past a level's last whole bucket from the levels
 * below.
 */
export interface EntriesQuery {
  readonly columns: readonly string[];
  readonly level: number;
  readonly first: number;
  readonly count: number;
  /** The largest numeric payload of the reply. */
  readonly maxBytes: number;
}
export interface EntriesReply extends Revision { readonly block: Samples | Envelope }

/** A reader of the run whose port `port` is (Run.results), in any thread, whatever solver serves it. */
export const openReader: (port: MessagePort) => ResultReader = reader;
