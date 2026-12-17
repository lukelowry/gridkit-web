import { Patch } from 'latkit';
import { isTerminal, openReader, serveReader, type ResultReader } from 'solver';
import { rowFiles, type RowFile } from 'solver/recording';
import { compare, PairRows, type Statistics } from './compare.js';
import { affine } from '../domain/measure.js';
import type { Followed, ResultBatch, ResultsCommand, ResultsMessage, ResultsReply, RowOf } from './protocol.js';
import { DerivedReader, overviewBytes, rowReader } from './derived-reader.js';

type Reader = ResultReader & Partial<Pick<DerivedReader, 'overview'>>;

/**
 * Prepare one column selection for successive reads of the State table or a single reference or hover.
 * Pin a row across shards, including when a switch has two rows at the same time.
 */
export function valueReader(reader: Reader, columns: readonly (string | null)[], maxBytes: number) {
  const indices = new Map<string, number>();
  const targets = columns.map(column => {
    if (column === null) return -1;
    if (!indices.has(column)) indices.set(column, indices.size);
    return indices.get(column)!;
  });
  const names = [...indices.keys()];
  const read = names.length && rowReader(reader, names, Math.min(maxBytes, 8 * (1 + names.length)));
  return async (row: RowOf, signal: AbortSignal) => {
    if (read) {
      const position = 'at' in row ? row : { from: row.row, wait: true };
      let { samples, state } = await read(position, signal, 1);
      while ('row' in row && !samples.times.length && !isTerminal(state)) ({ samples, state } = await read(position, signal, 1));
      if (samples.times.length) {
        if (names.length === columns.length) return samples.values;
        const values = new Float64Array(columns.length).fill(NaN);
        for (let i = 0; i < targets.length; i++) if (targets[i]! >= 0) values[i] = samples.values[targets[i]!]!;
        return values;
      }
    }
    return new Float64Array(columns.length).fill(NaN);
  };
}

/**
 * A followed field as the worker writes it: the columns it reads, and its fields of `table` for `count` frames of rows `raw`,
 * `stride` values each, its columns at `index` in each.
 */
interface Field {
  readonly name: string;
  readonly table: string;
  readonly columns: readonly string[];
  readonly cells: number;
  from: number;
  write(raw: Float64Array, count: number, stride: number, index: Int32Array): Record<string, Float32Array>;
}

/**
 * `followed` as the worker writes it, or null where it reads no column. A value plan writes each column as the run records it,
 * and nothing where a row records none. A band plan reads each column as its basis, as it is, or a change from its value at the
 * reference or the run's first row, measured in full precision before stored as Float32; and writes each group's least, greatest
 * and mean, its gaps left out.
 */
async function fieldOf(reader: Reader, { name, plan, from }: Followed, maxBytes: number, signal: AbortSignal): Promise<Field | null> {
  const columns: string[] = [], targets: number[] = [];
  const read = (column: string, target: number) => { columns.push(column); targets.push(target); };
  if (plan.kind === 'value') plan.columns.forEach((column, row) => { if (column !== null) read(column, row); });
  else plan.groups.forEach((group, index) => { for (const column of group) read(column, index); });
  if (!columns.length) return null;
  const target = Int32Array.from(targets), across = columns.length, size = plan.kind === 'value' ? plan.columns.length : plan.groups.length;
  const field = { name, table: plan.table, columns, from, cells: plan.kind === 'value' ? size : size * 3 };
  if (plan.kind === 'value') return { ...field, write(raw, count, stride, index) {
    const values = new Float32Array(count * size);
    if (across < size) values.fill(NaN);
    for (let t = 0; t < count; t++) for (let c = 0; c < across; c++) values[t * size + target[c]!] = raw[t * stride + index[c]!]!;
    return { [plan.field]: values };
  } };
  const offset = new Float64Array(across), scale = new Float64Array(across).fill(1), { basis } = plan;
  if (basis !== 'value') {
    const references = await valueReader(reader, columns, maxBytes)(plan.reference, signal);
    for (let column = 0; column < across; column++) ({ offset: offset[column], scale: scale[column] } = affine(basis, references[column]!));
  }
  const measured = (raw: Float64Array, t: number, stride: number, index: Int32Array, c: number) =>
    (raw[t * stride + index[c]!]! - offset[c]!) * scale[c]!;
  return { ...field, write(raw, count, stride, index) {
    // Rounding to Float32 keeps order, so the least of the rounded values is the rounded least.
    const cells = count * size, least = new Float32Array(cells).fill(Infinity), greatest = new Float32Array(cells).fill(-Infinity);
    const sum = new Float64Array(cells), seen = new Uint32Array(cells), mean = new Float32Array(cells);
    for (let t = 0; t < count; t++) for (let c = 0; c < across; c++) {
      const at = t * size + target[c]!, value = measured(raw, t, stride, index, c);
      if (!Number.isFinite(value)) continue;
      sum[at]! += value; seen[at]!++;
      if (value < least[at]!) least[at] = value;
      if (value > greatest[at]!) greatest[at] = value;
    }
    for (let i = 0; i < cells; i++) {
      const n = seen[i]!;
      if (n) mean[i] = sum[i]! / n; else least[i] = greatest[i] = mean[i] = NaN;
    }
    return { [plan.fields.least]: least, [plan.fields.greatest]: greatest, [plan.fields.mean]: mean };
  } };
}

/**
 * The rows of every field `followed` as latkit appends them, each field from its own row: one read of the columns of the fields
 * furthest behind, until they reach the next. Once all have caught up, each read waits for the rows the run records next, until
 * it has ended and every row is in.
 */
export async function* batches(reader: Reader, followed: readonly Followed[], maxBytes: number,
  signal: AbortSignal): AsyncGenerator<ResultBatch> {
  const reads: Followed[] = [];
  for (const field of followed) {
    signal.throwIfAborted();
    const { name, plan, from } = field;
    if (plan.kind !== 'band' || plan.basis !== 'value' || plan.groups.length !== 1) { reads.push(field); continue; }
    const overview = reader.overview?.(plan.groups[0]!);
    if (!overview) { reads.push(field); continue; }
    // The run is complete. Reuse the band calculated during derivation without reading every bus again.
    const { times, least, greatest, mean } = overview;
    for (let i = from; i < times.length;) {
      signal.throwIfAborted();
      const next = Math.min(times.length, i + Math.max(1, Math.floor(maxBytes / overviewBytes)));
      const patch = new Patch().append(plan.table, times.subarray(i, next), {
        [plan.fields.least]: least.subarray(i, next), [plan.fields.greatest]: greatest.subarray(i, next), [plan.fields.mean]: mean.subarray(i, next),
      });
      yield { bytes: patch.toBytes(), names: [name], next, through: times[next - 1]! };
      i = next;
    }
  }
  const fields = (await Promise.all(reads.map(field => fieldOf(reader, field, maxBytes, signal)))).filter(field => field !== null);
  while (fields.length) {
    let from = Math.min(...fields.map(field => field.from));
    const due = fields.filter(field => field.from === from);
    const ahead = Math.min(...fields.map(field => field.from > from ? field.from : Infinity));
    // The projection changes only when a late field catches up. In wide runs a packet can hold just one row.
    const columns: string[] = [], place = new Map<string, number>();
    const writes = due.map(field => {
      const index = new Int32Array(field.columns.length);
      field.columns.forEach((column, c) => {
        let at = place.get(column);
        if (at === undefined) { at = columns.length; place.set(column, at); columns.push(column); }
        index[c] = at;
      });
      return { field, index };
    });
    const read = rowReader(reader, columns, maxBytes), names = due.map(field => field.name);
    // A sparse recording expands to every element in the table. Bound the output as well as the input.
    const bytes = 8 + 4 * due.reduce((sum, field) => sum + field.cells, 0);
    const limit = bytes > 8 * (columns.length + 1) ? Math.max(1, Math.floor(maxBytes / bytes)) : Infinity;
    while (from < ahead) {
      const capacity = Math.min(limit, ahead - from);
      const { rows, state, samples: { times, values } } = await read({ from, wait: true }, signal,
        Number.isFinite(capacity) ? capacity : undefined);
      signal.throwIfAborted();
      if (times.length) {
        const tables = new Map<string, Record<string, Float32Array>>();
        for (const { field, index } of writes) {
          let fields = tables.get(field.table);
          if (!fields) tables.set(field.table, fields = Object.create(null) as Record<string, Float32Array>);
          Object.assign(fields, field.write(values, times.length, columns.length, index));
        }
        const patch = new Patch();
        for (const [table, written] of tables) patch.append(table, times, written);
        from += times.length;
        yield { bytes: patch.toBytes(), names, next: from, through: times[times.length - 1]! };
      }
      if (isTerminal(state) && from >= rows) return;
    }
    for (const field of due) field.from = from;
  }
}

/**
 * What a run's results worker serves: one reader of the run, each recording's batches as each is asked, values at a time, and the
 * frequencies it derives once the run has ended, in a row file `files` opens.
 */
export class ResultHost {
  #tables = new Map<string, ReturnType<typeof valueReader>>();
  #pairs = new Map<string, PairRows>();
  #reader: DerivedReader | undefined;
  #maxBytes = 0;
  #life = new AbortController();
  #feeds = new Map<number, { peer?: ResultReader; batches: AsyncGenerator<ResultBatch | Statistics>; abort: AbortController }>();
  constructor(private open: (port: MessagePort) => ResultReader, private files: () => Promise<RowFile>) {}
  #pair(name: string) {
    const reader = this.#pairs.get(name);
    if (!reader) throw new Error('The requested comparison is unavailable.');
    return reader;
  }
  #source(name: string) { return name ? this.#pair(name) : this.#read(); }
  #read() {
    if (!this.#reader) throw new Error('No results to read.');
    return this.#reader;
  }
  /** Register the feed before opening storage so a stop can also cancel an in-flight open. */
  async *#compare({ source, plan, tolerance }: Extract<ResultsCommand, { kind: 'compare' }>, peer: ResultReader, signal: AbortSignal) {
    let kept: PairRows | undefined;
    if (source) {
      kept = new PairRows(await this.files(), plan.candidate.length);
      if (signal.aborted) { await kept.retire(); signal.throwIfAborted(); }
      this.#pairs.set(source, kept);
    }
    yield* compare(this.#read(), peer, plan, tolerance, this.#maxBytes, signal, kept);
  }
  async handle(command: ResultsCommand): Promise<ResultBatch | Statistics | number | Float64Array | null> {
    switch (command.kind) {
      case 'open':
        await this.close();
        this.#reader = new DerivedReader(this.open(command.port), command.derived, this.files, command.packetBytes);
        this.#maxBytes = command.packetBytes;
        this.#life = new AbortController();
        return null;
      case 'share':
        serveReader(command.port, this.#read());
        return null;
      case 'compare': {
        this.#stop(command.feed);
        const abort = new AbortController(), peer = openReader(command.port);
        this.#feeds.set(command.feed, { abort, peer, batches: this.#compare(command, peer, abort.signal) });
        return null;
      }
      case 'violations':
        return this.#pair(command.source).violations(command.tolerance, this.#maxBytes);
      case 'release': {
        const reader = this.#pairs.get(command.source);
        this.#pairs.delete(command.source);
        this.#tables.delete(command.source);
        await reader?.retire();
        return null;
      }
      case 'follow': {
        this.#stop(command.feed);
        const abort = new AbortController();
        this.#feeds.set(command.feed, { abort, batches: batches(this.#source(command.source), command.followed, this.#maxBytes, abort.signal) });
        return null;
      }
      case 'next': {
        const feed = this.#feeds.get(command.feed);
        if (!feed) throw new Error('No result feed.');
        const next = await feed.batches.next();
        return next.done ? null : next.value;
      }
      case 'stop':
        this.#stop(command.feed);
        return null;
      case 'tableValues': {
        const { source, columns } = command;
        if (columns) this.#tables.set(source, valueReader(this.#source(source), columns, this.#maxBytes));
        const read = this.#tables.get(source);
        if (!read) throw new Error('No State columns to read.');
        return read(command.row, this.#life.signal);
      }
      case 'values':
        return valueReader(this.#source(command.source), command.columns, this.#maxBytes)(command.row, this.#life.signal);
      case 'derive':
        await this.#read().derive(command.angles, this.#life.signal);
        return null;
    }
  }
  #stop(id: number) {
    const feed = this.#feeds.get(id);
    if (!feed) return;
    this.#feeds.delete(id);
    feed.abort.abort();
    feed.peer?.close();
    void feed.batches.return(undefined).catch(() => {});
  }
  /** Stops every feed and read, and lets the run's port go. */
  close() {
    for (const id of [...this.#feeds.keys()]) this.#stop(id);
    this.#life.abort();
    const closed = this.#reader?.close();
    this.#reader = undefined;
    this.#tables.clear();
    const releases = [...this.#pairs.values()].map(reader => reader.retire());
    this.#pairs.clear();
    return Promise.all([closed, ...releases]);
  }
}
/** The buffer a reply gives up, moved to the main thread rather than copied. */
export function transferOf(value: ResultBatch | Statistics | number | Float64Array | null) {
  const buffer = value instanceof Float64Array ? value.buffer : value && typeof value === 'object' && 'bytes' in value ? value.bytes.buffer : null;
  return buffer instanceof ArrayBuffer ? [buffer] : [];
}

// Inside the worker: commands in order, each answered once; closing lets the run's port go before the worker ends.
if ('WorkerGlobalScope' in globalThis) {
  // Each run's derived frequencies in gridkit-derived/<name>, the folder opened when the first run derives.
  let files: Promise<(name: string) => Promise<RowFile>> | undefined;
  const host = new ResultHost(openReader, async () => {
    files ??= rowFiles('gridkit-derived').catch((cause: unknown) => { files = undefined; throw cause; });
    return (await files)(crypto.randomUUID());
  });
  self.onmessage = async ({ data }: MessageEvent<ResultsMessage>) => {
    if (data.kind === 'close') { try { await host.close(); } finally { self.close(); } return; }
    try {
      const value = await host.handle(data);
      self.postMessage({ id: data.id, value } satisfies ResultsReply, { transfer: transferOf(value) });
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error(String(cause));
      self.postMessage({ id: data.id, error: { name: error.name, message: error.message,
        ...('reason' in error && typeof error.reason === 'string' && { reason: error.reason }),
        ...('path' in error && typeof error.path === 'string' && { path: error.path }),
        ...('steps' in error && Array.isArray(error.steps) && { steps: error.steps }),
        ...('code' in error && typeof error.code === 'string' && { code: error.code }) } } satisfies ResultsReply);
    }
  };
}
