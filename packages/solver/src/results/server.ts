import { Patch } from 'latkit';
import { answerRequests } from '../requests.js';
import { isTerminal, SolverError } from '../solver.js';
import type { ResultReader } from '../results.js';
import { rowFiles } from '../storage/opfs.js';
import { reportCleanupFailure, type Recording } from '../storage/recording.js';
import type { RowFile } from '../storage/rows.js';
import { affine } from './protocol.js';
import type { ExtentQuery, Followed, ResultBatch, ResultsCommand, RowOf } from './protocol.js';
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

/** Reduce each bounded packet in the worker. Only two numbers cross the port. */
async function extent(reader: Reader, { columns, basis, reference, magnitude, window }: ExtentQuery,
  maxBytes: number, signal: AbortSignal) {
  if (!columns.length) return null;
  const read = rowReader(reader, columns, maxBytes);
  const transforms = basis === 'value' ? null
    : Array.from(await valueReader(reader, columns, maxBytes)(reference, signal), value => affine(basis, value));
  let low = Infinity, high = -Infinity;
  const total = 'at' in window ? 1 : window.count;
  for (let done = 0; done < total;) {
    const position = 'at' in window ? window : { from: window.from + done };
    const { samples } = await read(position, signal, total - done);
    if (!samples.times.length) break;
    for (let i = 0; i < samples.values.length; i++) {
      let value = samples.values[i]!;
      if (transforms) {
        const { offset, scale } = transforms[i % columns.length]!;
        value = (value - offset) * scale;
      }
      if (!Number.isFinite(value)) continue;
      if (magnitude) value = Math.abs(value);
      low = Math.min(low, value);
      high = Math.max(high, value);
    }
    done += samples.times.length;
  }
  return low <= high ? [low, high] as const : null;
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
  write(raw: Float64Array, count: number, stride: number, index: Int32Array, contiguous: boolean): Record<string, Float32Array>;
}

/**
 * `followed` as the worker writes it, or null where it reads no column. A value plan writes each column as the run records it,
 * and nothing where a row records none. A band plan reads each column as its basis, as it is, or a change from its value at the
 * reference or the run's first row, measured in full precision before stored as Float32; and writes each group's least, greatest
 * and mean, its gaps left out.
 */
async function fieldOf(reader: Reader, { name, plan, from }: Followed, maxBytes: number, signal: AbortSignal): Promise<Field | null> {
  const columns = plan.kind === 'value' ? plan.columns.filter(column => column !== null)
    : plan.groups.length === 1 ? plan.groups[0]! : plan.groups.flat();
  if (!columns.length) return null;
  const across = columns.length, size = plan.kind === 'value' ? plan.columns.length : plan.groups.length;
  const field = { name, table: plan.table, columns, from, cells: plan.kind === 'value' ? size : size * 3 };
  if (plan.kind === 'value') {
    const target = across === size ? null : new Int32Array(across);
    if (target) {
      let at = 0;
      plan.columns.forEach((column, i) => { if (column !== null) target[at++] = i; });
    }
    return { ...field, write(raw, count, stride, index, contiguous) {
      // The network and plot often request different contiguous groups in the same row.
      if (contiguous && across === size && stride === size) return { [plan.field]: new Float32Array(raw) };
      const values = new Float32Array(count * size);
      if (contiguous && across === size) {
        for (let t = 0, start = index[0]!; t < count; t++, start += stride)
          values.set(raw.subarray(start, start + size), t * size);
      } else {
        if (across < size) values.fill(NaN);
        for (let t = 0; t < count; t++) for (let c = 0; c < across; c++) values[t * size + (target ? target[c]! : c)] = raw[t * stride + index[c]!]!;
      }
      return { [plan.field]: values };
    } };
  }
  // Each group occupies one span in the request, even when other fields share some of its columns.
  const { basis, groups, fields } = plan;
  const offset = new Float64Array(basis === 'value' ? 0 : across), scale = new Float64Array(offset.length);
  if (basis !== 'value') {
    const references = await valueReader(reader, columns, maxBytes)(plan.reference, signal);
    for (let c = 0; c < across; c++) ({ offset: offset[c], scale: scale[c] } = affine(basis, references[c]!));
  }
  return { ...field, write(raw, count, stride, index, contiguous) {
    const cells = count * size, least = new Float32Array(cells), greatest = new Float32Array(cells), mean = new Float32Array(cells);
    for (let t = 0; t < count; t++) {
      const start = t * stride;
      let c = 0;
      for (let g = 0; g < size; g++) {
        const end = c + groups[g]!.length;
        let low = Infinity, high = -Infinity, sum = 0, n = 0;
        for (; c < end; c++) {
          const sample = raw[start + (contiguous ? index[0]! + c : index[c]!)]!;
          const value = basis === 'value' ? sample : (sample - offset[c]!) * scale[c]!;
          if (!Number.isFinite(value)) continue;
          low = Math.min(low, value);
          high = Math.max(high, value);
          sum += value;
          n++;
        }
        const at = t * size + g;
        least[at] = n ? low : NaN;
        greatest[at] = n ? high : NaN;
        mean[at] = n ? sum / n : NaN;
      }
    }
    return { [fields.least]: least, [fields.greatest]: greatest, [fields.mean]: mean };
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
      return { field, index, contiguous: index.every((column, i) => column === index[0]! + i) };
    });
    const read = rowReader(reader, columns, maxBytes), names = due.map(field => field.name);
    // Outputs can cover different subsets of the recorded rows. Bound the output as well as the input.
    const bytes = 8 + 4 * due.reduce((sum, field) => sum + field.cells, 0);
    const limit = bytes > 8 * (columns.length + 1) ? Math.max(1, Math.floor(maxBytes / bytes)) : Infinity;
    while (from < ahead) {
      const capacity = Math.min(limit, ahead - from);
      const { rows, state, samples: { times, values } } = await read({ from, wait: true }, signal,
        Number.isFinite(capacity) ? capacity : undefined);
      signal.throwIfAborted();
      if (times.length) {
        const tables = new Map<string, Record<string, Float32Array>>();
        for (const { field, index, contiguous } of writes) {
          let fields = tables.get(field.table);
          if (!fields) tables.set(field.table, fields = Object.create(null) as Record<string, Float32Array>);
          Object.assign(fields, field.write(values, times.length, columns.length, index, contiguous));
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

/** One view of the recording. Each feed advances only when the page asks for a batch. */
export class ResultHost {
  #table?: ReturnType<typeof valueReader>;
  #reader?: DerivedReader;
  #maxBytes = 0;
  #life = new AbortController();
  #feed: { batches: AsyncGenerator<ResultBatch>; abort: AbortController } | undefined;
  constructor(private reader: ResultReader, private files: () => Promise<RowFile>) {}
  #read() {
    if (!this.#reader) throw new Error('No results to read.');
    return this.#reader;
  }
  async handle(command: ResultsCommand, given: AbortSignal) {
    switch (command.kind) {
      case 'open':
        if (this.#reader) throw new Error('Results already open.');
        this.#reader = new DerivedReader(this.reader, command.derived, this.files, command.packetBytes);
        this.#maxBytes = command.packetBytes;
        return null;
      case 'follow': {
        this.#stop();
        const abort = new AbortController();
        this.#feed = { abort, batches: batches(this.#read(), command.followed, this.#maxBytes, abort.signal) };
        return this.#next();
      }
      case 'next': return this.#next();
      case 'stop':
        this.#stop();
        return null;
      case 'tableValues': {
        const { columns } = command;
        if (columns) this.#table = valueReader(this.#read(), columns, this.#maxBytes);
        const read = this.#table;
        if (!read) throw new Error('No State columns to read.');
        return read(command.row, AbortSignal.any([this.#life.signal, given]));
      }
      case 'extent':
        return extent(this.#read(), command.query, this.#maxBytes, AbortSignal.any([this.#life.signal, given]));
      case 'values':
        return valueReader(this.#read(), command.columns, this.#maxBytes)(command.row, AbortSignal.any([this.#life.signal, given]));
      default: throw new Error('Invalid result request.');
    }
  }
  async #next() {
    if (!this.#feed) throw new Error('No result feed.');
    const next = await this.#feed.batches.next();
    return next.done ? null : next.value;
  }
  #stop() {
    const feed = this.#feed;
    if (!feed) return;
    this.#feed = undefined;
    feed.abort.abort();
    void feed.batches.return(undefined).catch(() => {});
  }
  async close() {
    if (this.#life.signal.aborted) return;
    this.#life.abort();
    this.#stop();
    if (this.#reader) await this.#reader.close();
    else this.reader.close();
  }
}

let files: Promise<(name: string) => Promise<RowFile>> | undefined;
async function derivedFile() {
  files ??= rowFiles('gridkit-derived').catch((cause: unknown) => { files = undefined; throw cause; });
  return (await files)(crypto.randomUUID());
}

/** Keep the FP64 recording in its owning worker. Transfer only what the page requested. */
export function serveResults(port: MessagePort, recording: Pick<Recording, 'retain' | 'release' | 'rows' | 'artifact'>,
  openFile: () => Promise<RowFile> = derivedFile) {
  recording.retain();
  const host = new ResultHost({
    rows: (query, signal) => recording.rows(query, signal),
    close: () => void recording.release()?.catch(reportCleanupFailure),
  }, openFile);
  let chunks: AsyncIterator<ArrayBuffer> | undefined;
  const life = new AbortController();
  const close = () => {
    if (life.signal.aborted) return;
    life.abort();
    port.close();
    void chunks?.return?.().catch(reportCleanupFailure);
    void host.close().catch(reportCleanupFailure);
  };
  port.addEventListener('close', close, { once: true });
  answerRequests<ResultsCommand>(port, async (command, signal, moved) => {
    switch (command.kind) {
      case 'close': return close();
      case 'rows': {
        const reply = await recording.rows(command.query, AbortSignal.any([signal, life.signal]));
        moved.push(reply.samples.times.buffer as ArrayBuffer);
        return reply;
      }
      case 'artifact': {
        const { header, parts } = await recording.artifact(command.name);
        if (parts) chunks = parts;
        return header;
      }
      case 'chunk': {
        const next = await chunks?.next();
        if (!next || next.done) return null;
        moved.push(next.value);
        return next.value;
      }
      default: {
        const value = await host.handle(command, signal);
        const buffer = value instanceof Float64Array ? value.buffer : value && 'bytes' in value ? value.bytes.buffer : null;
        if (buffer instanceof ArrayBuffer) moved.push(buffer);
        return value;
      }
    }
  }, cause => ({ name: 'SolverError', ...SolverError.of(cause) }));
}
