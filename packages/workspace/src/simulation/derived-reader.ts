import { isTerminal, maxReadBytes, type ResultReader, type RowsQuery, type RowsReply, type RunState } from '@gridkit/solver';
import { Store, timeRange, type RowFile } from '@gridkit/solver/store';
import { derivedRead, frequencyLagSeconds, type DerivedContext, type DerivedRead } from './derived.js';

const turn = 2 * Math.PI;

/** GridKit reports principal angles in radians: a step wraps to the shorter way round, and an exact half-turn has none. */
function wrapped(delta: number) {
  if (delta > Math.PI) delta -= turn;
  else if (delta < -Math.PI) delta += turn;
  return Math.abs(delta) < Math.PI ? delta : NaN;
}

/** The frequencies a run derived: each angle's deviation, a column of `store` by its name, and the state the run ended in. */
interface Derivation { readonly store: Store; readonly file: RowFile; readonly state: RunState; readonly angles: ReadonlyMap<string, number> }

/**
 * A run's results, and the frequencies the app derives of them once the run has ended and `derive` is asked, kept in a row file
 * beside the run. Until then a derived column has nothing to read; after, it reads as a recorded one does. Any other read is the
 * run's own.
 */
export class DerivedReader implements ResultReader {
  #derived: Derivation | undefined;
  /** Each derived read's columns, split once into what the run records and what it derived. */
  #splits = new WeakMap<readonly string[], readonly (DerivedRead | null)[]>();

  constructor(private reader: ResultReader, private context: DerivedContext, private open: () => Promise<RowFile>) {}

  /**
   * Derives each of `angles`' frequency deviation, every row of the ended run in one pass: a first-order lag of its wrapped rate,
   * at rest before the first row, held through a step it cannot measure (equal times, a scheduled event), none where the angle is
   * missing.
   */
  async derive(angles: readonly string[], signal: AbortSignal) {
    if (this.#derived) return;
    const file = await this.open();
    try {
      const store = new Store(angles, file.file), width = angles.length, { events } = this.context;
      const lag = new Float64Array(width), before = new Float64Array(width).fill(NaN);
      let time = -Infinity, event = 0, state: RunState = 'running';
      for (let from = 0, rows = Infinity; from < rows;) {
        const reply = await this.reader.rows({ columns: angles, from, maxBytes: maxReadBytes }, signal);
        if (!isTerminal(reply.state)) throw new Error('A run derives its frequencies once it has ended.');
        ({ rows, state } = reply);
        const { times, values } = reply.samples, out = new Float64Array(times.length * (1 + width));
        if (!times.length) break;
        for (let frame = 0; frame < times.length; frame++) {
          const at = times[frame]!, dt = at - time, crossed = event < events.length && events[event]! <= at;
          while (event < events.length && events[event]! <= at) event++;
          const perSecond = dt > 0 && Number.isFinite(dt) && !crossed ? 1 / dt : NaN, gain = -Math.expm1(-dt / frequencyLagSeconds);
          const row = frame * (1 + width);
          out[row] = at;
          for (let k = 0; k < width; k++) {
            const angle = values[frame * width + k]!, rate = wrapped(angle - before[k]!) * perSecond / turn;
            if (Number.isFinite(rate)) lag[k]! += gain * (rate - lag[k]!);
            out[row + 1 + k] = Number.isNaN(angle) ? NaN : lag[k]!;
            before[k] = angle;
          }
          time = at;
        }
        store.append(out);
        from += times.length;
      }
      signal.throwIfAborted();
      this.#derived ={ store, file, state, angles: new Map(angles.map((angle, index) => [angle, index])) };
    } catch (cause) {
      void file.remove();
      throw cause;
    }
  }

  async rows(query: RowsQuery, signal?: AbortSignal): Promise<RowsReply> {
    if (!query.columns.some(column => column.startsWith('@'))) return this.reader.rows(query, signal);
    const derived = this.#derived;
    if (!derived) throw new Error('This run has not derived its frequencies.');
    let split = this.#splits.get(query.columns);
    if (!split) this.#splits.set(query.columns, split = query.columns.map(derivedRead));
    const { store, angles } = derived, width = query.columns.length, recorded = query.columns.filter((_, c) => !split[c]);
    const budget = Math.min(query.count || Infinity, Math.floor(query.maxBytes / (8 * (1 + width))));
    // The run places a read that holds a column it records, and the file one that holds none: both hold every row of the ended run.
    const reply = recorded.length ? await this.reader.rows({ ...query, columns: recorded, count: budget,
      maxBytes: Math.min(maxReadBytes, budget * 8 * (1 + recorded.length)) }, signal) : undefined;
    const first = reply?.samples.first ?? (query.at === undefined ? query.from ?? 0 : store.rowAt(store.extent, query.at));
    const count = reply?.samples.times.length ?? Math.max(0, Math.min(budget, store.extent.rows - first));
    const reads = split.flatMap(read => read ? [angles.get(read.angle)!] : []), file = store.read(first, count, reads);
    const values = new Float64Array(count * width), { baseHz } = this.context;
    for (let row = 0; row < count; row++) for (let c = 0, r = 0, d = 0; c < width; c++) {
      const read = split[c];
      values[row * width + c] = read ? (read.output === 'busFrequency' ? baseHz : 0) + file[count + row * reads.length + d++]!
        : reply!.samples.values[row * recorded.length + r++]!;
    }
    return { rows: reply?.rows ?? store.extent.rows, state: reply?.state ?? derived.state, range: reply?.range ?? timeRange(store.extent),
      samples: { first, columns: query.columns, times: reply?.samples.times ?? file.slice(0, count), values } };
  }

  close() {
    this.#derived?.store.retire();
    void this.#derived?.file.remove();
    this.reader.close();
  }
}
