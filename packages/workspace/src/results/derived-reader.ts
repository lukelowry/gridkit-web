import { isTerminal, type ResultReader, type RowsQuery, type RowsReply, type RunState } from 'solver';
import { maxReadBytes, RowStore, timeRange, type RowFile } from 'solver/recording';
import { clock, continuous, eventTimes, sameTime, type Instant } from './time.js';
import { derivedColumn, derivedRead, frequencyLagSeconds, frequencyOffset, type DerivedContext } from '../domain/derived.js';

const turn = 2 * Math.PI;

/** Both directions are equally short at a half-turn. Hold the filter there. */
function wrapped(delta: number) {
  if (Math.abs(delta) > turn) delta %= turn;
  if (delta > Math.PI) delta -= turn;
  else if (delta < -Math.PI) delta += turn;
  return Math.abs(delta) < Math.PI ? delta : NaN;
}

const misaligned = () => new Error('The recording returned incomplete or misaligned samples.');

/** Prepare the column lists once. Only a row wider than the packet needs multiple reads. */
export function rowReader(reader: ResultReader, columns: readonly string[], maxBytes: number) {
  const width = Math.floor(maxBytes / 8) - 1;
  if (width < 1 || !columns.length) throw new Error('A read must fit at least one column and its time.');
  const shards = columns.length <= width ? [columns] :
    Array.from({ length: Math.ceil(columns.length / width) }, (_, i) => columns.slice(i * width, (i + 1) * width));
  return async (position: { at: number } | { from: number; wait?: boolean }, signal: AbortSignal, count?: number): Promise<RowsReply> => {
    signal.throwIfAborted();
    const reply = await reader.rows({ ...position, columns: shards[0]!, maxBytes, ...count !== undefined && { count } }, signal);
    const { first, times, values } = reply.samples;
    if (('from' in position && first !== position.from) || (times.length && first + times.length > reply.rows) ||
        values.length !== times.length * shards[0]!.length || times.byteLength + values.byteLength > maxBytes ||
        (count !== undefined && times.length > count) || (!times.length && first < reply.rows)) throw misaligned();
    if (shards.length === 1 || !times.length) return reply;
    // Pin the absolute row even for an 'at' read. Another row at the same time may arrive between reads.
    if (times.length !== 1) throw misaligned();
    const row = new Float64Array(columns.length);
    row.set(values);
    for (let i = 1; i < shards.length; i++) {
      const shard = shards[i]!;
      const { samples } = await reader.rows({ columns: shard, from: first, count: 1, maxBytes }, signal);
      if (samples.first !== first || samples.times.length !== 1 || samples.times[0] !== times[0] || samples.values.length !== shard.length)
        throw misaligned();
      row.set(samples.values, i * width);
    }
    return { ...reply, samples: { first, times, columns, values: row } };
  };
}

/** Per frame, one FP64 time and three FP32 plot samples. */
export const overviewBytes = Float64Array.BYTES_PER_ELEMENT + 3 * Float32Array.BYTES_PER_ELEMENT;
interface Overview {
  readonly times: Float64Array;
  readonly least: Float32Array;
  readonly greatest: Float32Array;
  readonly mean: Float32Array;
}
interface Derivation {
  readonly overview: Overview | undefined;
  readonly store: RowStore;
  readonly file: RowFile;
  readonly state: RunState;
}

/** The file stores one FP64 deviation per angle. Both outputs share it, including in mixed reads. */
function projection(columns: readonly string[], store: RowStore, baseHz: number) {
  const recorded: string[] = [], reads: number[] = [], index = new Int32Array(columns.length), offsets = new Float64Array(columns.length);
  for (const [i, column] of columns.entries()) {
    const read = derivedRead(column);
    if (!read) {
      if (column.startsWith('@')) throw new Error(`Unknown derived column ${column}.`);
      // Negative indices identify raw columns, leaving zero for the first derived column.
      index[i] = -1 - recorded.length;
      recorded.push(column);
      continue;
    }
    const angle = store.column(read.angle);
    index[i] = reads.length;
    reads.push(angle);
    offsets[i] = frequencyOffset(read.output, baseHz);
  }
  return { recorded, reads, index, offsets };
}

/** Derive only on request. Keep one filter per bus between packets and publish only a complete pass. */
export class DerivedReader implements ResultReader {
  #derived: Derivation | undefined;
  #pending: Promise<void> | undefined;
  #life = new AbortController();
  #splits = new WeakMap<readonly string[], ReturnType<typeof projection> | null>();

  constructor(private reader: ResultReader, private context: DerivedContext, private open: () => Promise<RowFile>,
    private packetBytes = maxReadBytes) {}

  async derive(angles: readonly string[], signal: AbortSignal) {
    this.#life.signal.throwIfAborted();
    signal.throwIfAborted();
    if (this.#derived) return;
    return this.#pending ??= this.#compute(angles, AbortSignal.any([this.#life.signal, signal]))
      .finally(() => { this.#pending = undefined; });
  }

  async #compute(angles: readonly string[], signal: AbortSignal) {
    const width = angles.length, read = rowReader(this.reader, angles, this.packetBytes);
    const locate = clock(eventTimes(this.context.events));
    if (!Number.isFinite(this.context.baseHz) || this.context.baseHz <= 0) throw new Error('Invalid nominal frequency.');
    const file = await this.open();
    try {
      signal.throwIfAborted();
      const store = new RowStore(angles, file.file);
      const lag = new Float64Array(width), before = new Float64Array(width).fill(NaN);
      let previous: Instant | undefined, paired = false, ahead: RowsReply | undefined;
      let state: RunState = 'running', rows: number | undefined;
      let overview: Overview | undefined;
      for (let from = 0; rows === undefined || from < rows;) {
        const reply: RowsReply = ahead ?? await read({ from }, signal);
        ahead = undefined;
        signal.throwIfAborted();
        if (!isTerminal(reply.state)) throw new Error('A run derives its frequencies once it has ended.');
        if (rows !== undefined && (rows !== reply.rows || state !== reply.state)) throw misaligned();
        ({ rows, state } = reply);
        // Keep at most one packet of extrema and means, only when smaller than the source. Longer
        // studies use the same bounded reads as any other band.
        if (!from && width > 3 && rows * overviewBytes <= this.packetBytes)
          overview = { times: new Float64Array(rows), least: new Float32Array(rows), greatest: new Float32Array(rows), mean: new Float32Array(rows) };
        const { times, values } = reply.samples;
        if (!times.length) throw misaligned();
        const out = new Float64Array(times.length * (1 + width));
        for (let frame = 0; frame < times.length; frame++) {
          const at = times[frame]!, current = locate(at);
          const dt = previous ? current.time - previous.time : 0;
          if (dt < 0) throw new Error('Invalid solver time.');
          // A packet can end on the first of two rows at the switch.
          if (current.event && frame + 1 === times.length && from + times.length < rows)
            ahead = await read({ from: from + times.length }, signal);
          const next = times[frame + 1] ?? ahead?.samples.times[0];
          const pair = current.event && (previous?.time === current.time || next !== undefined && sameTime(current.time, next));
          const step = previous && continuous(previous, current, paired, pair);
          // Integrate a constant angular rate exactly. Compute gain/dt before multiplying by the angle
          // so even a very short interval never needs an unbounded intermediate angular velocity.
          const gain = step ? -Math.expm1(-dt / frequencyLagSeconds) : 0;
          const factor = step ? gain / dt / turn : 0;
          const row = frame * (1 + width);
          out[row] = at;
          for (let k = 0; k < width; k++) {
            const angle = values[frame * width + k]!, delta = wrapped(angle - before[k]!);
            if (step && Number.isFinite(delta)) lag[k]! += factor * delta - gain * lag[k]!;
            out[row + 1 + k] = Number.isFinite(angle) ? lag[k]! : NaN;
            before[k] = angle;
          }
          if (overview) {
            let least = Infinity, greatest = -Infinity, sum = 0, count = 0;
            for (let i = row + 1; i <= row + width; i++) {
              const value = out[i]!;
              if (!Number.isFinite(value)) continue;
              least = Math.min(least, value);
              greatest = Math.max(greatest, value);
              sum += value;
              count++;
            }
            const index = from + frame;
            overview.times[index] = at;
            overview.least[index] = count ? least : NaN;
            overview.greatest[index] = count ? greatest : NaN;
            overview.mean[index] = count ? sum / count : NaN;
          }
          previous = current;
          paired = pair;
        }
        store.append(out);
        from += times.length;
      }
      signal.throwIfAborted();
      this.#derived = { store, file, state, overview };
    } catch (cause) {
      await file.remove();
      throw cause;
    }
  }

  /** Only the exact set of angles in this run can use the all-bus band. */
  overview(columns: readonly string[]) {
    const derived = this.#derived;
    if (!derived?.overview || derived.store.columns.length !== columns.length) return;
    if (derived.store.columns.every((angle, i) => columns[i] === derivedColumn('frequencyDeviation', angle))) return derived.overview;
  }

  async rows(query: RowsQuery, signal?: AbortSignal): Promise<RowsReply> {
    this.#life.signal.throwIfAborted();
    signal?.throwIfAborted();
    const { columns } = query, width = columns.length;
    let split = this.#splits.get(columns);
    if (split === undefined) {
      if (columns.some(column => column.startsWith('@'))) {
        if (!this.#derived) throw new Error('This run has not derived its frequencies.');
        split = projection(columns, this.#derived.store, this.context.baseHz);
      } else split = null;
      this.#splits.set(columns, split);
    }
    if (!split) return this.reader.rows(query, signal);
    const { store, state } = this.#derived!, { recorded, reads, index, offsets } = split;
    const budget = Math.min(store.readCapacity(reads), query.count || Infinity, Math.floor(query.maxBytes / (8 * (1 + width))));
    if (budget < 1) throw new Error('The budget cannot fit a complete row.');
    const reply = recorded.length ? await this.reader.rows({ ...query, columns: recorded, count: budget,
      maxBytes: budget * 8 * (1 + recorded.length) }, signal) : undefined;
    signal?.throwIfAborted();
    const first = reply?.samples.first ?? (query.at === undefined ? query.from ?? 0 : store.rowAt(store.extent, query.at));
    const count = reply?.samples.times.length ?? Math.max(0, Math.min(budget, store.extent.rows - first));
    if (reply && (reply.rows !== store.extent.rows || reply.state !== state || (count && first + count > reply.rows) ||
        (query.from !== undefined && first !== query.from) || count > budget || reply.samples.values.length !== count * recorded.length ||
        (!count && first < reply.rows))) throw misaligned();
    const file = store.read(first, count, reads), times = file.subarray(0, count);
    const values = reply ? new Float64Array(count * width) : file.subarray(count);
    if (reply) {
      const raw = reply.samples;
      for (let row = 0; row < count; row++) {
        if (raw.times[row] !== times[row]) throw misaligned();
        for (let c = 0; c < width; c++) {
          const source = index[c]!;
          values[row * width + c] = source < 0 ? raw.values[row * recorded.length - 1 - source]! :
            offsets[c]! + file[count + row * reads.length + source]!;
        }
      }
    } else if (offsets.some(offset => offset !== 0)) {
      for (let row = 0; row < count; row++) for (let c = 0; c < width; c++) values[row * width + c]! += offsets[c]!;
    }
    return { rows: store.extent.rows, state, range: timeRange(store.extent), samples: { first, columns, times, values } };
  }

  async close() {
    if (this.#life.signal.aborted) return;
    this.#life.abort();
    this.reader.close();
    this.#derived?.store.retire();
    await this.#derived?.file.remove();
    await this.#pending?.catch(() => {});
  }
}
