import { Patch } from 'latkit';
import { isTerminal, openReader, type ResultReader, type RowsQuery } from '@gridkit/solver';
import { rowFiles, type RowFile } from '@gridkit/solver/store';
import { affine, type Basis } from '../domain/measure.js';
import type { ResultsCommand, ResultsMessage, ResultsReply } from './results.js';
import { DerivedReader } from './derived-reader.js';
import type { bandFields } from './plot.js';

/**
 * What a recording reads of the run, and how it writes each row of `table`: one column's value as `field`, as the run records
 * it, or nothing where the row records none; or a group's columns as their least, greatest and mean, each the field `fields`
 * names. Each of a group's columns reads as `basis`: as it is, or a change from its value at `reference` or its starting
 * reference. A view measures a value's change itself, from the value it holds at the reference.
 */
export type Plan =
  | { readonly kind: 'value'; readonly table: string; readonly field: string; readonly columns: readonly (string | null)[] }
  | { readonly kind: 'band'; readonly table: string; readonly fields: Readonly<Record<typeof bandFields[number], string>>;
      readonly groups: readonly (readonly string[])[]; readonly basis: Basis; readonly reference: number | null };

/** Columns a read of one row holds beside its time, under `maxBytes`. */
const widthOf = (maxBytes: number) => Math.floor(maxBytes / 8) - 1;
const shardsOf = <T>(items: readonly T[], width: number) =>
  Array.from({ length: Math.ceil(items.length / width) }, (_, index) => items.slice(index * width, (index + 1) * width));

/** Each column's value at `at`, or at the run's first row; none for a null column, or before the run has a row. */
export async function valuesAt(reader: DerivedReader, columns: readonly (string | null)[], at: number | null, maxBytes: number,
  signal: AbortSignal): Promise<Float64Array> {
  const values = new Float64Array(columns.length).fill(NaN);
  const read = columns.flatMap((column, index) => column === null ? [] : [index]);
  for (const shard of shardsOf(read, widthOf(maxBytes))) {
    const query: RowsQuery = { columns: shard.map(index => columns[index]!), count: 1, maxBytes: 8 * (1 + shard.length),
      ...at === null ? { from: 0, wait: true } : { at } };
    let { samples, state } = await reader.rows(query, signal);
    while (at === null && !samples.times.length && !isTerminal(state)) ({ samples, state } = await reader.rows(query, signal));
    if (samples.times.length) for (let i = 0; i < shard.length; i++) values[shard[i]!] = samples.values[i]!;
  }
  return values;
}

/** A field a recording follows, from row `from`: every row before it, it holds. */
export interface Followed { readonly name: string; readonly plan: Plan; readonly from: number }
/** A nonempty patch of fields `names`, which then hold every row before `next`, through solver time `through`. */
export interface ResultBatch { readonly bytes: Uint8Array; readonly names: readonly string[]; readonly next: number; readonly through: number }

/**
 * A followed field as the worker writes it: the columns it reads, and its fields of `table` for `count` frames of rows `raw`,
 * `stride` values each, its columns at `index` in each.
 */
interface Field {
  readonly name: string;
  readonly table: string;
  readonly columns: readonly string[];
  from: number;
  write(raw: Float64Array, count: number, stride: number, index: Int32Array): Record<string, Float32Array>;
}

/**
 * `followed` as the worker writes it, or null where it reads no column. A value plan writes each column as the run records it,
 * and nothing where a row records none. A band plan reads each column as its basis, as it is, or a change from its value at the
 * reference or the run's first row, measured in full precision before stored as Float32; and writes each group's least, greatest
 * and mean, its gaps left out.
 */
async function fieldOf(reader: DerivedReader, { name, plan, from }: Followed, maxBytes: number, signal: AbortSignal): Promise<Field | null> {
  const columns: string[] = [], targets: number[] = [];
  const read = (column: string, target: number) => { columns.push(column); targets.push(target); };
  if (plan.kind === 'value') plan.columns.forEach((column, row) => { if (column !== null) read(column, row); });
  else plan.groups.forEach((group, index) => { for (const column of group) read(column, index); });
  if (!columns.length) return null;
  const target = Int32Array.from(targets), across = columns.length, size = plan.kind === 'value' ? plan.columns.length : plan.groups.length;
  if (plan.kind === 'value') return { name, table: plan.table, columns, from, write(raw, count, stride, index) {
    const values = new Float32Array(count * size);
    if (across < size) values.fill(NaN);
    for (let t = 0; t < count; t++) for (let c = 0; c < across; c++) values[t * size + target[c]!] = raw[t * stride + index[c]!]!;
    return { [plan.field]: values };
  } };
  const offset = new Float64Array(across), scale = new Float64Array(across).fill(1), { basis } = plan;
  if (basis !== 'value') {
    const references = await valuesAt(reader, columns, plan.reference, maxBytes, signal);
    for (let column = 0; column < across; column++) ({ offset: offset[column], scale: scale[column] } = affine(basis, references[column]!));
  }
  const measured = (raw: Float64Array, t: number, stride: number, index: Int32Array, c: number) =>
    (raw[t * stride + index[c]!]! - offset[c]!) * scale[c]!;
  return { name, table: plan.table, columns, from, write(raw, count, stride, index) {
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
 * Rows of `columns` from row `from`, at most `count`, each row their values in order: a read per shard, each the same rows. The
 * first waits for a row while the run has none there.
 */
async function rowsOf(reader: DerivedReader, columns: readonly string[], from: number, count: number, maxBytes: number, signal: AbortSignal) {
  const shards = shardsOf(columns, widthOf(maxBytes));
  const reply = await reader.rows({ columns: shards[0]!, from, wait: true, maxBytes, ...Number.isFinite(count) && { count } }, signal);
  const rows = reply.samples.times.length;
  if (shards.length === 1 || !rows) return { ...reply, values: reply.samples.values };
  const values = new Float64Array(rows * columns.length);
  for (const [index, shard] of shards.entries()) {
    const raw = index ? (await reader.rows({ columns: shard, from, count: rows, maxBytes }, signal)).samples.values : reply.samples.values;
    const at = index * shards[0]!.length, across = shard.length;
    for (let t = 0; t < rows; t++) values.set(raw.subarray(t * across, (t + 1) * across), t * columns.length + at);
  }
  return { ...reply, values };
}

export interface CoordinateBatch { times: Float64Array; values: Float64Array }

/** Both axis columns come from the same solver rows, including across packet boundaries. */
async function* coordinates(reader: DerivedReader, columns: readonly string[], maxBytes: number, signal: AbortSignal) {
  let from = 0;
  while (true) {
    const { samples: { times }, values, rows, state } = await rowsOf(reader, columns, from, Infinity, maxBytes, signal);
    if (times.length) { from += times.length; yield { times, values }; }
    if (from >= rows && isTerminal(state)) return;
  }
}

/**
 * The rows of every field `followed` as latkit appends them, each field from its own row: one read of the columns of the fields
 * furthest behind, until they reach the next. Once all have caught up, each read waits for the rows the run records next, until
 * it has ended and every row is in.
 */
export async function* batches(reader: DerivedReader, followed: readonly Followed[], maxBytes: number,
  signal: AbortSignal): AsyncGenerator<ResultBatch> {
  const fields = (await Promise.all(followed.map(field => fieldOf(reader, field, maxBytes, signal)))).filter(field => field !== null);
  while (fields.length) {
    const from = Math.min(...fields.map(field => field.from)), due = fields.filter(field => field.from === from);
    const ahead = Math.min(...fields.map(field => field.from > from ? field.from : Infinity));
    const columns = [...new Set(due.flatMap(field => field.columns))], place = new Map(columns.map((column, index) => [column, index]));
    const { rows, state, samples: { times }, values } = await rowsOf(reader, columns, from, ahead - from, maxBytes, signal);
    const count = times.length;
    if (count) {
      const tables = new Map<string, Record<string, Float32Array>>();
      for (const field of due) {
        const written = field.write(values, count, columns.length, Int32Array.from(field.columns, column => place.get(column)!));
        tables.set(field.table, { ...tables.get(field.table), ...written });
        field.from += count;
      }
      const patch = new Patch();
      for (const [table, written] of tables) patch.append(table, times, written);
      yield { bytes: patch.toBytes(), names: due.map(field => field.name), next: from + count, through: times[count - 1]! };
    }
    if (fields.every(field => field.from >= rows) && isTerminal(state)) return;
  }
}

/**
 * What a run's results worker serves: one reader of the run, each recording's batches as each is asked, values at a time, and the
 * frequencies it derives once the run has ended, in a row file `files` opens.
 */
export class ResultHost {
  #reader: DerivedReader | undefined;
  #maxBytes = 0;
  #life = new AbortController();
  #feeds = new Map<number, { batches: AsyncGenerator<ResultBatch | CoordinateBatch>; abort: AbortController }>();
  constructor(private open: (port: MessagePort) => ResultReader, private files: () => Promise<RowFile>) {}
  #read() {
    if (!this.#reader) throw new Error('No results to read.');
    return this.#reader;
  }
  async handle(command: ResultsCommand): Promise<ResultBatch | CoordinateBatch | Float64Array | null> {
    switch (command.kind) {
      case 'open':
        this.close();
        this.#reader = new DerivedReader(this.open(command.port), command.derived, this.files);
        this.#maxBytes = command.packetBytes;
        this.#life = new AbortController();
        return null;
      case 'coordinates':
      case 'follow': {
        this.#stop(command.feed);
        const reader = this.#read(), abort = new AbortController();
        const stream = command.kind === 'coordinates' ? coordinates(reader, command.columns, this.#maxBytes, abort.signal)
          : batches(reader, command.followed, this.#maxBytes, abort.signal);
        this.#feeds.set(command.feed, { abort, batches: stream });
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
      case 'values':
        return valuesAt(this.#read(), command.columns, command.at, this.#maxBytes, this.#life.signal);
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
    void feed.batches.return(undefined).catch(() => {});
  }
  /** Stops every feed and read, and lets the run's port go. */
  close() {
    for (const id of [...this.#feeds.keys()]) this.#stop(id);
    this.#life.abort();
    this.#reader?.close();
    this.#reader = undefined;
  }
}
/** The buffer a reply gives up, moved to the main thread rather than copied. */
export function transferOf(value: ResultBatch | CoordinateBatch | Float64Array | null) {
  if (!value) return [];
  const buffers = 'times' in value ? [value.times.buffer, value.values.buffer] : ['bytes' in value ? value.bytes.buffer : value.buffer];
  return [...new Set(buffers)].filter((buffer): buffer is ArrayBuffer => buffer instanceof ArrayBuffer);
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
    if (data.kind === 'close') { host.close(); self.close(); return; }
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
