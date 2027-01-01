import type { Models } from 'formats';
import { load, Tiles, type LiveTiles } from 'latkit';
import { connect } from 'rpc';
import { failureOf, type Failure, type RecordedFields, type SolverOutput, type Source } from './engine.js';
import type { Extent, ExtentQuery, RowOf } from './measure.js';
import type { TimeRange } from './rows.js';
import type { EndState, RunCalls, RunEvent, RunInput } from './serve.js';
import type { Plan, TileLimits } from './tiles.js';

type RunState = 'preparing' | 'running' | EndState;
/** How far a run is: its rows, the times they cover, and what each holds, which never changes. */
export interface RunUpdate {
  readonly state: RunState;
  readonly rows: number;
  readonly range: TimeRange | null;
  readonly fields: RecordedFields | null;
  /** Whether IDA has said anything of its solve. It says nothing where GridKit refused what it was given. */
  readonly solved: boolean;
  readonly error?: Failure;
}
export const isTerminal = (state: RunState): state is EndState => state !== 'preparing' && state !== 'running';

/** What views draw of a run. */
export interface RunTiles {
  readonly source: LiveTiles;
  /** Records these plans, by name, and no others: each from the run's first row, or from where it stopped. */
  follow(plans: ReadonlyMap<string, Plan>): void;
  close(): void;
}
interface TileOptions extends TileLimits {
  /** The dataset `base` is. */
  readonly name: string;
  /** Views can draw each of `names` through that time. */
  reached(names: readonly string[], through: number): void;
  /** Nothing more is recorded. The run goes on, and can be asked again. */
  failed(cause: unknown): void;
}

/** One run. */
export interface Run {
  /** A row's values, read once the run has it. */
  values(columns: Int32Array, row: RowOf, signal: AbortSignal): Promise<Float64Array>;
  extent(query: ExtentQuery, signal: AbortSignal): Promise<Extent | null>;
  /** Records tables of `base`, which holds the axis and their rows, for views to draw. */
  record(base: Uint8Array, options: TileOptions): Promise<RunTiles>;
  /** An output, as GridKit writes one in CSV. */
  csv(source: Source): Promise<Blob>;
  /** What IDA has said so far. */
  solverOutput(): Promise<SolverOutput>;
  log(): Promise<Blob>;
  /** Stops the run. What it recorded stays. */
  stop(): Promise<void>;
  /** Ends the run and removes all it kept. */
  close(): Promise<void>;
}

export interface Solver {
  /** The solver's version and its components'. */
  readonly versions: Readonly<Record<string, string>>;
  readonly models: Models;
  /** Runs `input` and answers at once; `hear` is told of each step until it ends. */
  start(input: RunInput, hear: (update: RunUpdate) => void): Run;
}

/** A solver that gives each run a worker of its own, which `serveRun` serves. `setup` is what that worker makes its engine of. */
export function workerSolver<Setup>({ versions, models, worker, setup }: Pick<Solver, 'versions' | 'models'> & {
  worker(): Worker | MessagePort;
  setup(): Promise<Setup>;
}): Solver {
  return { versions, models, start(input, hear) {
    let update: RunUpdate = { state: 'preparing', rows: 0, range: null, fields: null, solved: false };
    const tell = (change: Partial<RunUpdate>) => { if (!isTerminal(update.state)) hear(update = { ...update, ...change }); };
    const failed = (cause: unknown) => tell({ state: 'failed', error: failureOf(cause) });
    const { api, close } = connect<RunCalls<Setup>, RunEvent>(worker(), { failed, heard(event) {
      if (event.kind === 'fields') tell({ state: 'running', fields: event.fields });
      else if (event.kind === 'rows') tell({ rows: event.rows, range: event.range });
      else if (event.kind === 'solved') tell({ solved: true });
      else tell({ state: event.state, ...event.error && { error: event.error } });
    } });
    setup().then(setup => api.start(setup, input)).catch(failed);
    return {
      values: api.values, extent: api.extent, csv: api.csv, solverOutput: api.solverOutput, log: api.log, stop: api.stop,
      async record(base, { name, reached, failed, packetBytes, pendingBytes }) {
        await Promise.all([api.record(base, { packetBytes, pendingBytes }), load({ workers: true })]);
        const life = new AbortController(), { signal } = life;
        const source = await Tiles.live(name, 'recording:/live.json', { fetch: async url => api.tile(url.replace(/^recording:\/+/, '')) });
        void (async () => {
          for (let next = api.next(signal);;) {
            const { updates, names, through } = await next;
            // The worker writes the next batch while this one is applied.
            next = api.next(signal);
            next.catch(() => {});
            for (const update of updates) await source.apply(update);
            signal.throwIfAborted();
            if (names.length) reached(names, through);
          }
        })().catch(cause => { if (!signal.aborted) failed(cause); });
        return {
          source,
          follow: plans => void api.follow(plans).catch(cause => { if (!signal.aborted) failed(cause); }),
          close() { life.abort(); source.destroy(); },
        };
      },
      close() {
        update = { ...update, state: 'cancelled' };
        return api.close().catch(() => {}).finally(close);
      },
    };
  } };
}
