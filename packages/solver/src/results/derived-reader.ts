import { isTerminal, type RunState } from '../solver.js';
import { maxReadBytes, type ResultReader, type RowsQuery, type RowsReply } from '../results.js';
import { RowStore, timeRange, type RowFile } from '../storage/rows.js';
import { clock, continuous, eventTimes, sameTime, type Instant } from './time.js';
import { derivedColumn, derivedRead, frequencyLagSeconds, frequencyOffset, type FrequencyInputs } from './derived.js';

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

/** Read a live group of deviations as angles alongside the other requested fields. The filter can
 * replace those angles in the incoming packet unless another field needs the original angles. */
function liveAngles(columns: readonly string[], angles: readonly string[]) {
  const offset = columns.findIndex(column => column.startsWith('@'));
  if (offset < 0 || !angles.every((angle, i) => columns[offset + i] === derivedColumn('frequencyDeviation', angle))) return;
  const inputs = [...columns];
  for (let i = 0; i < angles.length; i++) inputs[offset + i] = angles[i]!;
  if (inputs.some(name => name.startsWith('@')) || new Set(inputs).size !== inputs.length) return;
  return { inputs, offset };
}

/** One incremental pass over bus angles, shared by the plot, network, table and comparisons. */
export class DerivedReader implements ResultReader {
  #derived: Derivation | undefined;
  // Hand the filtered packet to a live plot once. Seeks and other readers use the committed FP64 rows.
  #recent: RowsReply['samples'] | undefined;
  #pass: AsyncGenerator<Derivation, void, readonly string[]> | undefined;
  #pending: Promise<void> | undefined;
  #life = new AbortController();
  #splits = new WeakMap<readonly string[], ReturnType<typeof projection> | null>();

  constructor(private reader: ResultReader, private context: FrequencyInputs, private open: () => Promise<RowFile>,
    private packetBytes = maxReadBytes) {}

  async #advance(columns: readonly string[]) {
    const pass = this.#pass ??= this.#compute(columns, this.#life.signal);
    try {
      const next = await pass.next(columns);
      if (next.done) throw misaligned();
      this.#derived = next.value;
      if (isTerminal(next.value.state)) this.#pass = undefined;
    } catch (cause) {
      this.#recent = this.#pass = this.#derived = undefined;
      throw cause;
    } finally {
      this.#pending = undefined;
    }
  }

  /** Read only as far as requested. A reader of earlier rows never waits for the live tail. */
  async #through(query: RowsQuery, signal?: AbortSignal) {
    const held = this.#derived;
    let first = query.from ?? 0;
    if (held && isTerminal(held.state)) return held;
    if (query.at !== undefined && held && query.at < held.store.extent.end) return held;
    if (query.at !== undefined || !query.wait && first >= (held?.store.extent.rows ?? 0)) {
      // The solver requires a real column. One angle identifies the last row at a duplicate time.
      const raw = await this.reader.rows({ ...query, columns: this.context.angles.slice(0, 1), count: 1 }, signal);
      if (raw.rows === 0) return raw;
      first = Math.min(raw.samples.first, raw.rows - 1);
    }
    let lastYield = performance.now();
    while (!this.#derived || !isTerminal(this.#derived.state) && first >= this.#derived.store.extent.rows) {
      signal?.throwIfAborted();
      await (this.#pending ??= this.#advance(query.columns));
      // Long seeks share the solver worker with live ingestion and cancellation.
      if (performance.now() - lastYield >= 16) {
        await new Promise(resolve => setTimeout(resolve, 0));
        lastYield = performance.now();
      }
      signal?.throwIfAborted();
    }
    return this.#derived;
  }

  async *#compute(columns: readonly string[], signal: AbortSignal): AsyncGenerator<Derivation, void, readonly string[]> {
    const { angles } = this.context, width = angles.length;
    const plan = (requested: readonly string[]) => {
      const direct = liveAngles(requested, angles);
      const read = rowReader(this.reader, direct?.inputs ?? angles, this.packetBytes);
      return { requested, direct, read };
    };
    let packet = plan(columns);
    const locate = clock(eventTimes(this.context.events));
    if (!Number.isFinite(this.context.baseHz) || this.context.baseHz <= 0) throw new Error('Invalid nominal frequency.');
    const file = await this.open();
    try {
      signal.throwIfAborted();
      const store = new RowStore(angles, file.file);
      const lag = new Float64Array(width), before = new Float64Array(width).fill(NaN);
      let previous: Instant | undefined, paired = false, ahead: RowsReply | undefined;
      let overview: Overview | undefined;
      for (let from = 0;;) {
        if (!ahead && packet.requested !== columns) packet = plan(columns);
        const { read, direct } = packet;
        const reply: RowsReply = ahead ?? await read({ from, wait: true }, signal);
        ahead = undefined;
        signal.throwIfAborted();
        let { rows, state } = reply;
        // A completed short recording can keep its entire band in one packet.
        if (!from && isTerminal(state) && width > 3 && rows * overviewBytes <= this.packetBytes)
          overview = { times: new Float64Array(rows), least: new Float32Array(rows), greatest: new Float32Array(rows), mean: new Float32Array(rows) };
        const { times, values } = reply.samples, stride = reply.samples.columns.length;
        if (!times.length) {
          if (isTerminal(state)) { yield { store, file, state, overview }; return; }
          continue;
        }
        const out = new Float64Array(times.length * (1 + width));
        for (let frame = 0; frame < times.length; frame++) {
          const at = times[frame]!, current = locate(at);
          const dt = previous ? current.time - previous.time : 0;
          if (dt < 0) throw new Error('Invalid solver time.');
          // Only the first sample at a switch needs lookahead. Its partner may arrive in the next live packet.
          if (current.event && previous && previous.time !== current.time && frame + 1 === times.length &&
              (from + times.length < rows || !isTerminal(state))) {
            do {
              ahead = await read({ from: from + times.length, wait: true }, signal);
              signal.throwIfAborted();
            } while (!ahead.samples.times.length && !isTerminal(ahead.state));
            ({ rows, state } = ahead);
          }
          const next = times[frame + 1] ?? ahead?.samples.times[0];
          const pair = current.event && (previous?.time === current.time || next !== undefined && sameTime(current.time, next));
          const step = previous && continuous(previous, current, paired, pair);
          // Integrate a constant angular rate exactly. Compute gain/dt before multiplying by the angle
          // so even a very short interval never needs an unbounded intermediate angular velocity.
          const gain = step ? -Math.expm1(-dt / frequencyLagSeconds) : 0;
          const factor = step ? gain / dt / turn : 0;
          const row = frame * (1 + width), start = frame * stride + (direct?.offset ?? 0);
          out[row] = at;
          for (let k = 0; k < width; k++) {
            const angle = values[start + k]!, delta = wrapped(angle - before[k]!);
            if (step && Number.isFinite(delta)) lag[k]! += factor * delta - gain * lag[k]!;
            out[row + 1 + k] = Number.isFinite(angle) ? lag[k]! : NaN;
            before[k] = angle;
          }
          if (direct) values.set(out.subarray(row + 1, row + 1 + width), start);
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
        this.#recent = direct ? { ...reply.samples, columns: packet.requested } : undefined;
        from += times.length;
        const done = isTerminal(state) && from === rows;
        columns = yield { store, file, state: done ? state : 'running', overview: done ? overview : undefined };
        if (done) return;
      }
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
    if (!this.#splits.has(columns) && !columns.some(column => column.startsWith('@'))) this.#splits.set(columns, null);
    if (this.#splits.get(columns) === null) return this.reader.rows(query, signal);
    const held = await this.#through(query, signal);
    if ('samples' in held) return { ...held, samples: { ...held.samples, columns } };
    const { store, state } = held;
    let split = this.#splits.get(columns);
    if (!split) {
      split = projection(columns, store, this.context.baseHz);
      this.#splits.set(columns, split);
    }
    const { recorded, reads, index, offsets } = split;
    const budget = Math.min(store.readCapacity(reads), query.count || Infinity, Math.floor(query.maxBytes / (8 * (1 + width))));
    if (budget < 1) throw new Error('The budget cannot fit a complete row.');
    const first = query.at === undefined ? query.from ?? 0 : store.rowAt(store.extent, query.at);
    const rows = store.extent.rows, range = timeRange(store.extent);
    const limit = Math.max(0, Math.min(budget, rows - first));
    const recent = this.#recent;
    if (recent?.columns === columns && recent.first === first && recent.times.length === limit) {
      this.#recent = undefined;
      return { rows, state, range, samples: { ...recent, columns } };
    }
    const reply = recorded.length && limit ? await this.reader.rows({ from: first, columns: recorded, count: limit,
      maxBytes: limit * 8 * (1 + recorded.length) }, signal) : undefined;
    signal?.throwIfAborted();
    // The raw file can have a tighter read limit, or have grown since we computed this packet.
    const count = reply?.samples.times.length ?? limit;
    if (reply && (reply.samples.first !== first || !count || count > limit ||
        reply.samples.values.length !== count * recorded.length)) throw misaligned();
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
    return { rows, state, range, samples: { first, columns, times, values } };
  }

  async close() {
    if (this.#life.signal.aborted) return;
    this.#life.abort();
    this.reader.close();
    await this.#pending?.catch(() => {});
    this.#derived?.store.retire();
    await this.#derived?.file.remove();
    this.#recent = this.#pass = undefined;
  }
}
