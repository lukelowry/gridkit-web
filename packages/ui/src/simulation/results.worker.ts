import { Patch } from 'latkit';
import { isTerminal, openReader, type ResultReader, type RowsQuery } from '@gridkit/solver';
import { affine, type Basis } from '../domain/measure.js';
import type { ResultsCommand, ResultsMessage, ResultsReply } from './results.js';
import { DerivedReader } from './derived-reader.js';
import { rateColumn, steppedColumn } from './derived.js';
import { bandFields } from './plot.js';

/**
 * What a recording reads of the run, and how it writes each row of `table`: one column's value as `field`, or nothing where the
 * row records none; or a group's columns as their least, greatest and mean. Each column reads as `basis`: a change from its value
 * at `reference` or its starting reference, or its rate, a column the reader derives.
 */
export type Plan =
  | { readonly kind: 'value'; readonly table: string; readonly field: string; readonly columns: readonly (string | null)[];
      readonly basis: Basis; readonly reference: number | null }
  | { readonly kind: 'band'; readonly table: string; readonly groups: readonly (readonly string[])[];
      readonly basis: Basis; readonly reference: number | null };

/** Each read column's `(value - offset) * scale`, applied in full precision. */
interface Measures { readonly offset: Float64Array; readonly scale: Float64Array }
/** Where a shard's columns go: the first's index among the plan's columns, how many, and the row or group each fills. */
interface Shard { readonly names: readonly string[]; readonly first: number; readonly across: number; readonly target: Int32Array }
/**
 * Each group's least and greatest, frame by frame, and the sum and count of its mean. Rounding to Float32 keeps order, so the
 * least of the rounded values is the rounded least.
 */
interface Band { readonly least: Float32Array; readonly greatest: Float32Array; readonly sum: Float64Array; readonly seen: Uint32Array }

/** Columns a read of one row holds beside its time, under `maxBytes`. */
const widthOf = (maxBytes: number) => Math.floor(maxBytes / 8) - 1;
const shardsOf = <T>(items: readonly T[], width: number) =>
  Array.from({ length: Math.ceil(items.length / width) }, (_, index) => items.slice(index * width, (index + 1) * width));

/** A nonempty patch and the last solver time it contains. Every recording starts at the first row. */
export interface ResultBatch { readonly bytes: Uint8Array; readonly through: number }

/** A batch as latkit appends it to every row of `table`: the one place the solver's times become latkit's coordinates. */
const appended = (table: string, times: Float64Array, fields: Readonly<Record<string, Float32Array>>) =>
  ({ bytes: new Patch().append(table, times, fields).toBytes(), through: times[times.length - 1]! });

/**
 * Read at the requested time. From start, a value uses row zero and a stepped output uses the first measurable interval.
 */
export async function valuesAt(reader: DerivedReader, columns: readonly (string | null)[], at: number | null, maxBytes: number,
  signal: AbortSignal): Promise<Float64Array> {
  const values = new Float64Array(columns.length).fill(NaN);
  const direct: number[] = [], stepped: number[] = [];
  columns.forEach((column, index) => {
    if (column !== null) (at === null && steppedColumn(column) ? stepped : direct).push(index);
  });
  async function read(indices: number[], from: number) {
    for (const shard of shardsOf(indices, widthOf(maxBytes))) {
      const query: RowsQuery = { columns: shard.map(index => columns[index]!), count: 1, maxBytes: 8 * (1 + shard.length),
        ...at === null ? { from, wait: true } : { at } };
      let { samples, state } = await reader.rows(query, signal);
      while (at === null && !samples.times.length && !isTerminal(state)) ({ samples, state } = await reader.rows(query, signal));
      if (samples.times.length) for (let i = 0; i < shard.length; i++) values[shard[i]!] = samples.values[i]!;
    }
  }
  await read(direct, 0);
  if (stepped.length) {
    const from = await reader.firstInterval(columns[stepped[0]!]!, maxBytes, signal);
    if (from >= 0) await read(stepped, from);
  }
  return values;
}

/** Writes a shard's frames into the rows they fill, each value measured, then stored as Float32. */
function scatter(into: Float32Array, raw: Float64Array, count: number, size: number, { first, across, target }: Shard, { offset, scale }: Measures) {
  for (let t = 0; t < count; t++) for (let c = 0; c < across; c++) {
    const column = first + c;
    into[t * size + target[c]!] = (raw[t * across + c]! - offset[column]!) * scale[column]!;
  }
}
/** Folds a shard's frames into each group's band, each value measured, its gaps left out. */
function fold({ least, greatest, sum, seen }: Band, raw: Float64Array, count: number, size: number, { first, across, target }: Shard,
  { offset, scale }: Measures) {
  for (let t = 0; t < count; t++) for (let c = 0; c < across; c++) {
    const column = first + c, at = t * size + target[c]!, value = (raw[t * across + c]! - offset[column]!) * scale[column]!;
    if (!Number.isFinite(value)) continue;
    sum[at]! += value; seen[at]!++;
    if (value < least[at]!) least[at] = value;
    if (value > greatest[at]!) greatest[at] = value;
  }
}

/**
 * `plan`'s rows of the run as latkit appends them, a batch per read from the run's first row: once caught up, each read holds
 * for more, until the run has ended and every row is in.
 */
export async function* batches(reader: DerivedReader, plan: Plan, maxBytes: number, signal: AbortSignal): AsyncGenerator<ResultBatch> {
  const columns: string[] = [], targets: number[] = [], rate = plan.basis === 'rate';
  const read = (column: string, target: number) => { columns.push(rate ? rateColumn(column) : column); targets.push(target); };
  if (plan.kind === 'value') plan.columns.forEach((column, row) => { if (column !== null) read(column, row); });
  else plan.groups.forEach((group, index) => { for (const column of group) read(column, index); });
  if (!columns.length) return;
  const width = widthOf(maxBytes), size = plan.kind === 'value' ? plan.columns.length : plan.groups.length;
  const shards = shardsOf(columns, width).map((names, index): Shard =>
    ({ names, first: index * width, across: names.length, target: Int32Array.from(targets.slice(index * width, index * width + names.length)) }));
  // A rate is its own column, read as it is.
  const basis = rate ? 'value' : plan.basis;
  // Every row reads its own column in storage order, already measured as a raw value.
  const dense = plan.kind === 'value' && basis === 'value' && columns.length === size && shards.length === 1;
  const measures = dense ? undefined : {
    offset: new Float64Array(columns.length), scale: new Float64Array(columns.length).fill(1),
  };
  if (measures && basis !== 'value') {
    const references = await valuesAt(reader, columns, plan.reference, maxBytes, signal);
    for (let column = 0; column < columns.length; column++)
      ({ offset: measures.offset[column], scale: measures.scale[column] } = affine(basis, references[column]!));
  }
  for (let from = 0; ;) {
    const { rows, state, samples } = await reader.rows({ columns: shards[0]!.names, from, wait: true, maxBytes }, signal);
    const count = samples.times.length, cells = count * size;
    if (count) {
      const values = plan.kind === 'value' ? new Float32Array(cells) : undefined;
      const band = values ? undefined : { least: new Float32Array(cells).fill(Infinity), greatest: new Float32Array(cells).fill(-Infinity),
        sum: new Float64Array(cells), seen: new Uint32Array(cells) };
      if (values && columns.length < size) values.fill(NaN);
      for (const [index, shard] of shards.entries()) {
        const raw = index ? (await reader.rows({ columns: shard.names, from, count, maxBytes }, signal)).samples.values : samples.values;
        if (dense) values!.set(raw);
        else if (values) scatter(values, raw, count, size, shard, measures!);
        else fold(band!, raw, count, size, shard, measures!);
      }
      if (plan.kind === 'value') yield appended(plan.table, samples.times, { [plan.field]: values! });
      else {
        const { least, greatest, sum, seen } = band!, mean = new Float32Array(cells);
        for (let i = 0; i < cells; i++) {
          const n = seen[i]!;
          if (n) mean[i] = sum[i]! / n; else least[i] = greatest[i] = mean[i] = NaN;
        }
        yield appended(plan.table, samples.times, { least, greatest, mean } satisfies Record<typeof bandFields[number], Float32Array>);
      }
      from += count;
    }
    if (from >= rows && isTerminal(state)) return;
  }
}

/** What a run's results worker serves: one reader of the run, each recording's batches as each is asked, and values at a time. */
export class ResultHost {
  #reader: DerivedReader | undefined;
  #maxBytes = 0;
  #life = new AbortController();
  #feeds = new Map<number, { batches: AsyncGenerator<ResultBatch>; abort: AbortController }>();
  constructor(private open: (port: MessagePort) => ResultReader) {}
  #read() {
    if (!this.#reader) throw new Error('No results to read.');
    return this.#reader;
  }
  async handle(command: ResultsCommand): Promise<ResultBatch | Float64Array | null> {
    switch (command.kind) {
      case 'open':
        this.close();
        this.#reader = new DerivedReader(this.open(command.port), command.derived);
        this.#maxBytes = command.packetBytes;
        this.#life = new AbortController();
        return null;
      case 'follow': {
        this.#stop(command.feed);
        const reader = this.#read(), abort = new AbortController();
        this.#feeds.set(command.feed, { abort, batches: batches(reader, command.plan, this.#maxBytes, abort.signal) });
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
export const transferOf = (value: ResultBatch | Float64Array | null) =>
  (value ? [('bytes' in value ? value.bytes : value).buffer] : []).filter((buffer): buffer is ArrayBuffer => buffer instanceof ArrayBuffer);

// Inside the worker: commands in order, each answered once; closing lets the run's port go before the worker ends.
if ('WorkerGlobalScope' in globalThis) {
  const host = new ResultHost(openReader);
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
