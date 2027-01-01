import { derivedOutputs, frequencyOffset } from './derived.js';
import { SolverError, type RecordedFields } from './engine.js';
import { anglesOf, blocksOf, columnCount, recordingFits } from './fields.js';
import { Frequency } from './frequency.js';
import { RowStore, type Blocks } from './rows.js';

/** Rows read of a run: their times, then their values, time-major. NaN is a gap. */
interface Samples { readonly times: Float64Array; readonly values: Float64Array }
const samples = (data: Float64Array, count: number): Samples => ({ times: data.subarray(0, count), values: data.subarray(count) });

/** What the frequencies read beside the run: the case's own, and the times of its events. */
export interface RunContext { readonly baseHz: number; readonly events: readonly number[] }
/** Where each column asked for is read: `recorded` or `derived`, the other negative, and what is added to it. */
interface Split { readonly recorded: Int32Array | null; readonly derived: Int32Array; readonly offsets: Float64Array }

/** A run's columns: those it records, then those derived from its bus angles, which are computed only as far as something reads them. */
export class Columns {
  readonly rows: RowStore;
  /** The run has every row it will have. */
  #ended = false;
  readonly #angles: Int32Array;
  readonly #recorded: number;
  readonly #splits = new WeakMap<Int32Array, Split | null>();
  #frequency: Frequency | undefined;
  #turn: Promise<unknown> = Promise.resolve();
  #changed!: Promise<void>;
  #change!: () => void;

  /** `file` keeps the rows, and `derived` opens one for the frequencies. */
  constructor(fields: RecordedFields, file: Blocks, private readonly context: RunContext, private readonly derived: () => Promise<Blocks>,
    private readonly packetBytes = 8 << 20) {
    this.#recorded = columnCount(fields);
    if (!recordingFits(this.#recorded)) throw new SolverError('output', 'Invalid recording width.');
    this.rows = new RowStore(fields.flatMap(({ variables, ids }) => variables.map(() => ids.length)), file);
    const block = anglesOf(blocksOf(fields));
    this.#angles = Int32Array.from(block?.ids ?? [], (_, i) => block!.first + i);
    this.#wait();
  }

  #wait() { this.#changed = new Promise(resolve => { this.#change = resolve; }); }
  /** Has everything `until` holds look again. */
  look() { this.#change(); this.#wait(); }
  append(rows: Float64Array) {
    const { extent, width } = this.rows;
    for (let i = 0, last = extent.rows ? extent.end : -Infinity; i < rows.length; last = rows[i]!, i += width + 1)
      if (rows[i]! < last) throw new SolverError('output', 'The recording\'s times are not ordered.');
    this.rows.append(rows);
    this.look();
  }
  end() { this.#ended = true; this.look(); }

  /** What `read` answers once it is not null, asked again whenever the run has more rows or has ended. */
  async until<T>(read: (ended: boolean) => Promise<T | null>, signal: AbortSignal): Promise<T> {
    for (;;) {
      signal.throwIfAborted();
      // Taken before reading, so nothing that comes meanwhile is missed.
      const changed = this.#changed, value = await read(this.#ended);
      if (value !== null) return value;
      await new Promise<void>((resolve, reject) => {
        const leave = () => reject(signal.reason);
        if (signal.aborted) leave();
        signal.addEventListener('abort', leave, { once: true });
        void changed.then(() => { signal.removeEventListener('abort', leave); resolve(); });
      });
    }
  }

  /** Null where the run records every column. */
  #split(columns: Int32Array): Split | null {
    let split = this.#splits.get(columns);
    if (split !== undefined) return split;
    if (columns.every(column => column < this.#recorded)) split = null;
    else {
      const recorded = columns.map(column => column < this.#recorded ? column : -1);
      const derived = new Int32Array(columns.length).fill(-1), offsets = new Float64Array(columns.length);
      columns.forEach((column, i) => {
        const place = column - this.#recorded;
        if (place < 0) return;
        const output = derivedOutputs[Math.floor(place / this.#angles.length)]?.output;
        if (!output) throw new SolverError('invalid', 'This run did not record that column.');
        derived[i] = place % this.#angles.length;
        offsets[i] = frequencyOffset(output, this.context.baseHz);
      });
      split = { recorded: recorded.some(column => column >= 0) ? recorded : null, derived, offsets };
    }
    this.#splits.set(columns, split);
    return split;
  }

  /** The frequencies through row `last`, or as far as the run goes. Readers take turns, and the worker answers others between slices. */
  #derive(last: number) {
    const turn = this.#turn.then(async () => {
      const frequency = this.#frequency ??= new Frequency(this.rows, this.#angles, await this.derived(), this.context.events, this.packetBytes);
      for (let rested = performance.now(); frequency.store.extent.rows <= last && frequency.advance(this.#ended);)
        if (performance.now() - rested > 16) { await new Promise(resolve => setTimeout(resolve)); rested = performance.now(); }
      return frequency.store;
    });
    // One that could not be kept starts over.
    this.#turn = turn.catch(() => { this.#frequency = undefined; });
    return turn;
  }

  /** At most `count` rows from `first`, and `maxBytes` of them, one at least: fewer where the run, or what is derived of it, has no more yet. */
  async read(first: number, count: number, columns: Int32Array, maxBytes = this.packetBytes): Promise<Samples> {
    const { rows } = this, split = this.#split(columns), width = columns.length;
    count = Math.min(count, Math.max(1, Math.floor(maxBytes / (8 * (1 + width)))), rows.readCapacity(split ? split.recorded ?? this.#angles : columns), rows.extent.rows - first);
    if (count <= 0) return { times: new Float64Array(0), values: new Float64Array(0) };
    if (!split) return samples(rows.read(first, count, columns), count);
    const store = await this.#derive(first + count - 1);
    count = Math.max(0, Math.min(count, store.extent.rows - first));
    const { times, values } = samples(store.read(first, count, split.derived), count);
    const recorded = split.recorded && samples(rows.read(first, count, split.recorded), count).values;
    for (let row = 0, at = 0; row < count; row++) for (let c = 0; c < width; c++, at++)
      values[at] = split.derived[c]! < 0 ? recorded ? recorded[at]! : NaN : values[at]! + split.offsets[c]!;
    return { times, values };
  }
}
