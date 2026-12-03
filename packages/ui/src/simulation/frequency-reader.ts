import { isTerminal, type ResultReader, type RowsQuery, type RowsReply } from '@gridkit/solver';
import { frequencySignal, type FrequencyContext } from './frequency.js';

const turn = 2 * Math.PI;
interface Angle { input: number; absolute: number[]; deviation: number[] }
interface Layout {
  id: number; inputs: string[]; angleInputs: string[]; angles: Angle[]; direct: [number, number][]; dense: 'absolute' | 'deviation' | null;
  tail?: { next: number; time: number; angles: Float64Array };
}
interface Pending { controller: AbortController; users: number; reply: Promise<RowsReply> }

/** Compile each feed's columns once. Both frequency measures and a visible Va share one native read. */
function layoutOf(columns: readonly string[], id: number): Layout {
  const inputs = new Map<string, number>(), angles = new Map<number, Angle>(), direct: [number, number][] = [];
  columns.forEach((column, output) => {
    const split = column.startsWith('@') ? column.indexOf(':') : -1;
    const derived = split < 0 ? undefined : frequencySignal(column.slice(1, split));
    const name = derived ? column.slice(split + 1) : column;
    const input = inputs.get(name) ?? inputs.size;
    inputs.set(name, input);
    if (!derived) { direct.push([input, output]); return; }
    let angle = angles.get(input);
    if (!angle) angles.set(input, angle = { input, absolute: [], deviation: [] });
    (derived.absolute ? angle.absolute : angle.deviation).push(output);
  });
  const names = [...inputs.keys()], ordered = [...angles.values()], dense = ordered.length === columns.length;
  return { id, inputs: names, angles: ordered, angleInputs: ordered.map(angle => names[angle.input]!), direct,
    dense: dense && ordered.every(angle => angle.absolute.length === 1) ? 'absolute'
      : dense && ordered.every(angle => angle.deviation.length === 1) ? 'deviation' : null };
}

/** GridKit reports principal angles in radians. An exact half-turn has no unique direction. */
function angleRate(delta: number, scale: number) {
  if (delta > Math.PI) delta -= turn;
  else if (delta < -Math.PI) delta += turn;
  return Math.abs(delta) < Math.PI ? delta * scale : NaN;
}

/** Index of the first event strictly after the previous sample, including when seeking backwards. */
function after(events: readonly number[], time: number) {
  let low = 0, high = events.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (events[mid]! <= time) low = mid + 1; else high = mid;
  }
  return low;
}

/** A run-local, worker-side view of native rows. An ordinary solver read takes the original path. */
export class FrequencyReader implements ResultReader {
  #layouts = new WeakMap<readonly string[], Layout | null>();
  #nextLayout = 0;
  // Live feed arrays keep their own layouts. Reuse equivalent arrays sent by another view or the State table's next seek.
  #byColumns = new Map<string, Layout>();
  // Two completed immutable packets cover a plot and network following the same signal at slightly different speeds.
  #recent = new Map<string, RowsReply>();
  #pending = new Map<string, Pending>();
  constructor(private reader: ResultReader, private context: FrequencyContext) {}

  #layout(columns: readonly string[]) {
    const existing = this.#layouts.get(columns);
    if (existing !== undefined) return existing;
    let layout: Layout | null = null;
    if (columns.some(name => name.startsWith('@'))) {
      const key = JSON.stringify(columns);
      layout = this.#byColumns.get(key) ?? layoutOf(columns, this.#nextLayout++);
      this.#byColumns.delete(key);
      this.#byColumns.set(key, layout);
      if (this.#byColumns.size > 4) this.#byColumns.delete(this.#byColumns.keys().next().value!);
    }
    this.#layouts.set(columns, layout);
    return layout;
  }

  async rows(query: RowsQuery, signal: AbortSignal): Promise<RowsReply> {
    const layout = this.#layout(query.columns);
    if (!layout) return this.reader.rows(query, signal);
    signal.throwIfAborted();
    const count = Math.min(query.count || Infinity, Math.floor(query.maxBytes / (8 * (1 + query.columns.length))));
    if (query.from === undefined) return this.#calculate(query, layout, count, signal);
    const key = layout.id + '/' + query.from + '/' + count + '/' + !!query.wait;
    const cached = this.#recent.get(key);
    if (cached) return cached;
    let entry = this.#pending.get(key);
    if (!entry) {
      const controller = new AbortController();
      const reply = this.#calculate(query, layout, count, controller.signal).then(result => {
        if (!controller.signal.aborted && result.samples.times.length &&
            (result.samples.times.length === count || isTerminal(result.state))) {
          if (this.#recent.size >= 2) this.#recent.delete(this.#recent.keys().next().value!);
          this.#recent.set(key, result);
        }
        return result;
      }).finally(() => { if (this.#pending.get(key)?.controller === controller) this.#pending.delete(key); });
      this.#pending.set(key, entry = { controller, users: 0, reply });
    }
    const shared = entry;
    shared.users++;
    try {
      return await new Promise<RowsReply>((resolve, reject) => {
        const abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        shared.reply.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
      });
    } finally {
      if (--shared.users === 0 && this.#pending.get(key) === shared) {
        this.#pending.delete(key);
        shared.controller.abort();
      }
    }
  }

  async #calculate(query: RowsQuery, layout: Layout, count: number, signal: AbortSignal): Promise<RowsReply> {
    const reply = await this.reader.rows({ ...query, columns: layout.inputs, count }, signal);
    const { times, first, values: raw } = reply.samples;
    if (!times.length) return { ...reply, samples: { ...reply.samples, columns: query.columns } };

    const tail = layout.tail;
    const preceding = new Float64Array(layout.angles.length);
    let previousTime = -Infinity;
    if (tail?.next === first) {
      preceding.set(tail.angles);
      previousTime = tail.time;
    } else if (first > 0) {
      const columns = layout.angleInputs;
      const previous = (await this.reader.rows({ columns, from: first - 1, count: 1, maxBytes: 8 * (1 + columns.length) }, signal)).samples;
      if (previous.times.length) { previousTime = previous.times[0]!; preceding.set(previous.values); }
    }
    const values = new Float64Array(times.length * query.columns.length), { events, baseHz } = this.context;
    let event = after(events, previousTime);
    for (let frame = 0; frame < times.length; frame++) {
      const time = times[frame]!, dt = time - previousTime;
      const crossed = event < events.length && events[event]! <= time;
      while (event < events.length && events[event]! <= time) event++;
      const scale = dt > 0 && Number.isFinite(dt) && !crossed ? 1 / (turn * dt) : NaN;
      const src = frame * layout.inputs.length, dst = frame * query.columns.length;
      if (layout.dense) {
        // Network tiles and traces read one quantity in element order. Walk contiguous doubles with no per-bus objects.
        const base = layout.dense === 'absolute' ? baseHz : 0;
        for (let i = 0; i < preceding.length; i++) {
          const current = raw[src + i]!;
          values[dst + i] = base + angleRate(current - preceding[i]!, scale);
          preceding[i] = current;
        }
      } else {
        for (const [input, output] of layout.direct) values[dst + output] = raw[src + input]!;
        for (let i = 0; i < layout.angles.length; i++) {
          const angle = layout.angles[i]!, current = raw[src + angle.input]!;
          const rate = angleRate(current - preceding[i]!, scale);
          for (const output of angle.absolute) values[dst + output] = baseHz + rate;
          for (const output of angle.deviation) values[dst + output] = rate;
          preceding[i] = current;
        }
      }
      previousTime = time;
    }
    if (query.from !== undefined) layout.tail = { next: first + times.length, time: previousTime, angles: preceding };
    return { ...reply, samples: { first, times, columns: query.columns, values } };
  }
  close() {
    for (const { controller } of this.#pending.values()) controller.abort();
    this.#pending.clear();
    this.#recent.clear();
    this.#byColumns.clear();
    this.reader.close();
  }
}
