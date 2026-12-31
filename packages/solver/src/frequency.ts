import { frequencyLagSeconds } from './derived.js';
import { RowStore, type Blocks } from './rows.js';
import { clock, continuous, eventTimes, sameTime, type Instant } from './time.js';

const turn = 2 * Math.PI;
/** Both directions are equally short at a half-turn. Hold the filter there. */
function wrapped(delta: number) {
  if (Math.abs(delta) > turn) delta %= turn;
  if (delta > Math.PI) delta -= turn; else if (delta < -Math.PI) delta += turn;
  return Math.abs(delta) < Math.PI ? delta : NaN;
}

/** Each bus's frequency deviation, from its recorded angle: one pass over the run, which goes only as far as it is read. */
export class Frequency {
  readonly store: RowStore;
  readonly #locate: (time: number) => Instant;
  readonly #lag: Float64Array;
  readonly #before: Float64Array;
  #previous: Instant | undefined;
  #paired = false;

  /** `angles` are the run's columns of its bus angles, and `events` the times that may break an angle. */
  constructor(private readonly run: RowStore, private readonly angles: Int32Array, file: Blocks, events: readonly number[], private readonly bytes: number) {
    this.store = new RowStore([angles.length], file);
    this.#locate = clock(eventTimes(events));
    this.#lag = new Float64Array(angles.length);
    this.#before = new Float64Array(angles.length).fill(NaN);
  }

  /** Derives the next rows, and answers whether there were any. The first row at an event waits for the next, unless the run has `ended`. */
  advance(ended: boolean): boolean {
    const { angles, run, store } = this, width = angles.length, from = store.extent.rows, there = run.extent.rows - from;
    if (there <= 0) return false;
    const count = Math.min(there, Math.max(1, Math.floor(this.bytes / (8 * (1 + width))))), ahead = Math.min(there, count + 1);
    const read = run.read(from, ahead, angles), out = new Float64Array(count * (1 + width)), lag = this.#lag, before = this.#before;
    let rows = 0;
    for (; rows < count; rows++) {
      const at = read[rows]!, next = rows + 1 < ahead ? read[rows + 1] : undefined, previous = this.#previous, current = this.#locate(at);
      if (current.event && previous && previous.time !== current.time && next === undefined && !ended) break;
      const dt = previous ? current.time - previous.time : 0;
      const pair = current.event && (previous?.time === current.time || next !== undefined && sameTime(current.time, next));
      const step = previous && continuous(previous, current, this.#paired, pair);
      // Integrate a constant angular rate exactly. Compute gain/dt before multiplying by the angle, so a very short interval stays bounded.
      const gain = step ? -Math.expm1(-dt / frequencyLagSeconds) : 0, factor = step ? gain / dt / turn : 0;
      const row = rows * (1 + width), start = ahead + rows * width;
      out[row] = at;
      for (let k = 0; k < width; k++) {
        const angle = read[start + k]!, delta = wrapped(angle - before[k]!);
        if (step && Number.isFinite(delta)) lag[k]! += factor * delta - gain * lag[k]!;
        out[row + 1 + k] = Number.isFinite(angle) ? lag[k]! : NaN;
        before[k] = angle;
      }
      this.#previous = current;
      this.#paired = pair;
    }
    store.append(out.subarray(0, rows * (1 + width)));
    return rows > 0;
  }
}
