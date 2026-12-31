import { readIdaDiagnostics, type SolverFile, type Timing } from 'formats';
import { expose, transfer, type Port } from 'rpc';
import { Columns, type RunContext } from './columns.js';
import { failureOf, SolverError, type Engine, type EngineEvent, type Failure, type Files, type RecordedFields } from './engine.js';
import { columnCount, recordingBytes } from './fields.js';
import { extentOf, valuesAt, type ExtentQuery, type RowOf } from './measure.js';
import { timeRange, type TimeRange } from './rows.js';
import { openStorage, type Storage } from './storage.js';
import { TileRecording, type Plan, type TileLimits } from './tiles.js';

/** A run as it is asked for: its solver file, the files that names, and what its frequencies read of the case and its events. */
export interface RunInput extends RunContext { readonly solver: SolverFile; readonly files: Files }
export type EndState = 'completed' | 'cancelled' | 'failed';
/** What a run's worker says of it, in order. */
export type RunEvent =
  | { readonly kind: 'fields'; readonly fields: RecordedFields }
  | { readonly kind: 'rows'; readonly rows: number; readonly range: TimeRange }
  | { readonly kind: 'timing'; readonly timing: Timing }
  | { readonly kind: 'ida' }
  | { readonly kind: 'end'; readonly state: EndState; readonly error?: Failure };

/** What a run's worker answers. */
export type RunCalls<Setup> = ReturnType<typeof answers<Setup>>;

function answers<Setup>(say: (event: RunEvent) => void, engineOf: (setup: Setup) => Engine, open: () => Promise<Storage>) {
  let storage: Promise<Storage> | undefined, engine: { stop(): void } | undefined, fields: RecordedFields = [], ended = false;
  let columns: Columns | undefined, tiles: Promise<TileRecording> | undefined;
  const log: string[] = [];
  let ida: Blob | undefined;
  const recorded = () => { if (columns) return columns; throw new SolverError('unavailable', 'Nothing is recorded yet.'); };
  const written = () => { if (ida) return ida; throw new SolverError('unavailable', 'No IDA diagnostics are written.'); };
  const recording = () => { if (tiles) return tiles; throw new SolverError('unavailable', 'Nothing is drawn yet.'); };

  function end(state: EndState, error?: Failure) {
    if (ended) return;
    ended = true;
    engine?.stop();
    columns?.end();
    say({ kind: 'end', state, ...error && { error } });
  }
  function hear(event: EngineEvent, kept: Storage, rows: Awaited<ReturnType<Storage['numbers']>>, input: RunInput) {
    if (ended) return;
    try {
      if (event.kind === 'log') log.push(event.text + '\n');
      else if (event.kind === 'timing') say(event);
      else if (event.kind === 'ida') { ida = event.file; say({ kind: 'ida' }); }
      else if (event.kind === 'fields') {
        columns = new Columns(event.fields, rows, input, () => kept.numbers());
        rows.reserve(recordingBytes(input.solver, columnCount(event.fields)) ?? 0);
        fields = event.fields;
        say(event);
      } else if (event.kind === 'rows') {
        const run = recorded(), { rows } = run;
        run.append(event.rows);
        say({ kind: 'rows', rows: rows.extent.rows, range: timeRange(rows.extent)! });
      } else if (event.error) end('failed', event.error);
      else if (columns?.rows.extent.rows) end('completed');
      else throw new SolverError('output', 'The simulation recorded no samples.');
    } catch (cause) { end('failed', failureOf(cause, 'output')); }
  }
  async function closeTiles() {
    const open = tiles;
    tiles = undefined;
    await open?.then(tiles => tiles.close(), () => {});
  }

  return {
    async start(setup: Setup, input: RunInput) {
      const kept = await (storage ??= open()), rows = await kept.numbers();
      if (!ended) engine = engineOf(setup).run(input.solver, input.files, event => hear(event, kept, rows, input));
      // An engine can end as it starts.
      if (ended) engine?.stop();
    },
    async values(wanted: Int32Array, row: RowOf, signal: AbortSignal) {
      const values = await valuesAt(recorded(), wanted, row, signal);
      return transfer(values, [values.buffer]);
    },
    extent: (query: ExtentQuery, signal: AbortSignal) => extentOf(recorded(), query, signal),
    /** Starts the tiles anew, in place of any before. */
    async record(base: Uint8Array, limits: TileLimits) {
      const run = recorded();
      await closeTiles();
      const opened = tiles = storage!.then(async kept => TileRecording.open(base, await kept.tiles(), run, limits));
      await opened;
    },
    follow: async (plans: ReadonlyMap<string, Plan>) => (await recording()).follow(plans),
    next: async (signal: AbortSignal) => (await recording()).next(signal),
    tile: async (path: string) => (await recording()).file(path),
    csv() {
      const { rows } = recorded();
      const parts = rows.csv(rows.extent, fields.flatMap(({ class: kind, variables, ids }) => variables.flatMap(variable => ids.map(id => `${kind}_${id}_${variable}`))));
      return new Response(new ReadableStream({ pull(to) { const { done, value } = parts.next(); if (done) to.close(); else to.enqueue(value); } }),
        { headers: { 'Content-Type': 'text/csv' } }).blob();
    },
    log: () => new Blob(log, { type: 'text/plain' }),
    ida: () => written(),
    /** Reads the file anew: its steps leave with the answer. */
    async diagnostics() {
      const read = readIdaDiagnostics(await written().text());
      return transfer(read, Object.values(read.steps).map(column => column.buffer));
    },
    stop: () => end('cancelled'),
    async close() {
      end('cancelled');
      await closeTiles();
      await (await storage?.catch(() => undefined))?.remove();
    },
  };
}

/** Serves one run from its worker, on the engine `engineOf` makes of what the page sends with it. */
export function serveRun<Setup>(port: Port, engineOf: (setup: Setup) => Engine, open: () => Promise<Storage> = openStorage) {
  const say = expose<RunEvent>(port, answers<Setup>(event => say(event), engineOf, open));
}
