import type { SolverFile } from 'formats';
import { expose, transfer, type Port } from 'rpc';
import { Columns, type RunContext } from './columns.js';
import { failureOf, SolverError, type Engine, type EngineEvent, type Failure, type Files, type RecordedFields, type SolverOutput, type Source } from './engine.js';
import { columnCount, recordingBytes } from './fields.js';
import { extentOf, valuesAt, type ExtentQuery, type RowOf } from './measure.js';
import { RowStore, timeRange, type Blocks, type TimeRange } from './rows.js';
import { openStorage, type Storage } from './storage.js';
import { TileRecording, type Plan, type TileLimits } from './tiles.js';

/** A run as it is asked for: its solver file, the files that names, and what its frequencies read of the case and its events. */
export interface RunInput extends RunContext { readonly solver: SolverFile; readonly files: Files }
export type EndState = 'completed' | 'cancelled' | 'failed';
/** What a run's worker says of it, in order. */
export type RunEvent =
  | { readonly kind: 'fields'; readonly fields: RecordedFields }
  | { readonly kind: 'rows'; readonly rows: number; readonly range: TimeRange }
  | { readonly kind: 'solved' }
  | { readonly kind: 'end'; readonly state: EndState; readonly error?: Failure };

/** What a run's worker answers. */
export type RunCalls<Setup> = ReturnType<typeof answers<Setup>>;

function answers<Setup>(say: (event: RunEvent) => void, engineOf: (setup: Setup) => Engine, open: () => Promise<Storage>) {
  let storage: Promise<Storage> | undefined, engine: { stop(): void } | undefined, ended = false;
  let columns: Columns | undefined, tiles: Promise<TileRecording> | undefined;
  /** What each output holds, once its header is read. */
  const outputs: { [source in Source]?: { readonly fields: RecordedFields; readonly rows: RowStore } } = {};
  const log: string[] = [];
  const recorded = () => { if (columns) return columns; throw new SolverError('unavailable', 'Nothing is recorded yet.'); };
  const written = (source: Source) => { const output = outputs[source]; if (output) return output; throw new SolverError('unavailable', 'Nothing is recorded yet.'); };
  const recording = () => { if (tiles) return tiles; throw new SolverError('unavailable', 'Nothing is drawn yet.'); };

  function end(state: EndState, error?: Failure) {
    if (ended) return;
    ended = true;
    engine?.stop();
    columns?.end();
    say({ kind: 'end', state, ...error && { error } });
  }
  function hear(event: EngineEvent, kept: Storage, files: Readonly<Record<Source, Blocks>>, input: RunInput) {
    if (ended) return;
    try {
      if (event.kind === 'log') log.push(event.text + '\n');
      else if (event.kind === 'end') {
        if (event.error) end('failed', event.error);
        else if (columns?.rows.extent.rows) end('completed');
        else throw new SolverError('output', 'The simulation recorded no samples.');
      } else if (event.source === 'solver') {
        if (event.kind === 'fields') outputs.solver = { fields: event.fields, rows: new RowStore([columnCount(event.fields)], files.solver) };
        else {
          const { rows } = written('solver'), first = !rows.extent.rows;
          rows.append(event.rows);
          if (first) say({ kind: 'solved' });
        }
      } else if (event.kind === 'fields') {
        const { fields } = event;
        columns = new Columns(fields, files.model, input, () => kept.numbers());
        files.model.reserve(recordingBytes(input.solver, columnCount(fields)) ?? 0);
        outputs.model = { fields, rows: columns.rows };
        say({ kind: 'fields', fields });
      } else {
        const run = recorded(), { rows } = run;
        run.append(event.rows);
        say({ kind: 'rows', rows: rows.extent.rows, range: timeRange(rows.extent)! });
      }
    } catch (cause) { end('failed', failureOf(cause, 'output')); }
  }
  async function closeTiles() {
    const open = tiles;
    tiles = undefined;
    await open?.then(tiles => tiles.close(), () => {});
  }

  return {
    async start(setup: Setup, input: RunInput) {
      const kept = await (storage ??= open()), files = { model: await kept.numbers(), solver: await kept.numbers() };
      if (!ended) engine = engineOf(setup).run(input.solver, input.files, event => hear(event, kept, files, input));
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
    csv(source: Source) {
      const { fields, rows } = written(source);
      const parts = rows.csv(rows.extent, fields.flatMap(({ class: kind, variables, ids }) => variables.flatMap(variable => ids.map(id => `${kind}_${id}_${variable}`))));
      return new Response(new ReadableStream({ pull(to) { const { done, value } = parts.next(); if (done) to.close(); else to.enqueue(value); } }),
        { headers: { 'Content-Type': 'text/csv' } }).blob();
    },
    solverOutput(): SolverOutput {
      const { fields: [ida], rows } = written('solver'), names = ida!.variables, { extent: { rows: count }, width } = rows;
      const read = rows.read(0, count, Int32Array.from({ length: width }, (_, column) => column)), columns: Record<string, Float64Array<ArrayBuffer>> = { t: read.slice(0, count) };
      names.forEach((name, column) => {
        const values = columns[name] = new Float64Array(count);
        for (let row = 0, at = count + column; row < count; row++, at += width) values[row] = read[at]!;
      });
      return transfer(columns, Object.values(columns).map(({ buffer }) => buffer));
    },
    log: () => new Blob(log, { type: 'text/plain' }),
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
