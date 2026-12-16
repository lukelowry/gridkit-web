import type { Models } from './model/models.js';
import { z } from 'zod';

const location = z.string().trim().min(1);
export const solverConfigSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('service'), base: location }),
  z.strictObject({ kind: z.literal('wasm'), module: location }),
]);
export type SolverConfig = z.infer<typeof solverConfigSchema>;

/** Each study defines the contents of its solver file. */
export type SolverFile = Record<string, unknown>;

/** A file a solver file names. Its name is unique to its content; its bytes are made only when a solver asks for them. */
export interface NamedFile {
  readonly name: string;
  open(): Blob | Promise<Blob>;
}

export type TimeRange = readonly [number, number];
/** A run's name, which the page gives it. */
export type RunId = string;

/** Versions of the connected solver, by component. */
export type Engine = Readonly<Record<string, string>>;

export interface CaseFormat {
  readonly models: Models;
  readonly states: boolean;
  readonly partitions: boolean;
  readonly events: readonly string[];
}

export interface Solver {
  readonly engine: Engine;
  readonly revision: string;
  readonly formats: ReadonlyMap<string, CaseFormat>;
  /** Prepare the network without starting a run or retiring its results. */
  loadCase?(model: NamedFile): Promise<void>;
  /** Apply an operating point to the case selected by this client. */
  loadState?(state: NamedFile): Promise<void>;
  /**
   * Runs a solver file and answers at once; what the solver lacks is sent, and the run started, behind it. `files` are the files
   * the solver file names: each is opened only if the solver asks for it.
   */
  start(solver: SolverFile, files: readonly NamedFile[]): Run;
  /** Stops the solver, ending every run it follows and what it holds. */
  close(): void;
}

export interface Run {
  /** Resolves when the solver accepts this study and retires the previous recording. */
  readonly accepted: Promise<void>;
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
 * A solver's failure, wherever it runs. Its codes: unsupported_case, cancelled, invalid, busy, missing (a file a run names that it was not given), expired,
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
export const artifactFiles = { results: 'results.csv', log: 'run.log' } as const;
export type ArtifactName = keyof typeof artifactFiles;
/** A file a run offers: a link the browser downloads itself, or one made as it is written into `output`, which it closes. */
export type Artifact = { readonly name: ArtifactName; readonly file: typeof artifactFiles[ArtifactName] }
  & ({ readonly href: string } | { write(output: WritableStream<Uint8Array>): Promise<void> });
