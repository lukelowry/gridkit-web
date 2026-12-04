import { isTerminal, maxReadBytes, type ResultReader, type RowsQuery, type RowsReply } from '@gridkit/solver';
import { derivedOutputs, type DerivedContext, type DerivedName } from './derived.js';

const turn = 2 * Math.PI;
/** What a derived column reads: one of the derived outputs, or the rate of a column. */
type Derivation = DerivedName | 'rate';
const arity = new Map<string, number>([...derivedOutputs.map(({ output, inputs }) => [output, inputs.length] as const), ['rate', 1]]);
/** The columns one derivation fills, and the inputs each reads, `arity` of them in a row. */
interface Group { readonly derivation: Derivation; readonly outputs: Int32Array; readonly inputs: Int32Array }
interface Layout {
  readonly id: number;
  /** The run's columns these read, each once. */
  readonly inputs: readonly string[];
  readonly direct: readonly (readonly [number, number])[];
  readonly groups: readonly Group[];
  /** Whether any reads its inputs' first row, which `first` keeps once read. */
  readonly origin: boolean;
  first?: Float64Array;
  tail?: { next: number; time: number; inputs: Float64Array };
}
interface Pending { controller: AbortController; users: number; reply: Promise<RowsReply> }

/** Compile each feed's columns once. Derived columns and the columns they read share one native read. */
function layoutOf(columns: readonly string[], id: number): Layout {
  const inputs = new Map<string, number>(), direct: [number, number][] = [];
  const groups = new Map<Derivation, { outputs: number[]; inputs: number[] }>();
  const input = (name: string) => {
    let index = inputs.get(name);
    if (index === undefined) inputs.set(name, index = inputs.size);
    return index;
  };
  columns.forEach((column, output) => {
    const split = column.startsWith('@') ? column.indexOf(':') : -1;
    const derivation = column.slice(1, split) as Derivation, names = column.slice(split + 1).split(',');
    if (split < 0 || arity.get(derivation) !== names.length) { direct.push([input(column), output]); return; }
    let group = groups.get(derivation);
    if (!group) groups.set(derivation, group = { outputs: [], inputs: [] });
    group.outputs.push(output);
    for (const name of names) group.inputs.push(input(name));
  });
  return { id, inputs: [...inputs.keys()], direct, origin: groups.has('dissipatingEnergy'),
    groups: [...groups].map(([derivation, group]) => ({ derivation, outputs: Int32Array.from(group.outputs), inputs: Int32Array.from(group.inputs) })) };
}

/** GridKit reports principal angles in radians: a step wraps to the shorter way round, and an exact half-turn has none. */
function wrapped(delta: number) {
  if (delta > Math.PI) delta -= turn;
  else if (delta < -Math.PI) delta += turn;
  return Math.abs(delta) < Math.PI ? delta : NaN;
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

/**
 * Writes one frame of each group's columns into `values` at `at`, from its inputs in `now` at `from`, the frame `before`, and
 * the first row `first`. A step lasting `perSecond` reciprocal seconds; NaN where there is none to read.
 */
function derive(groups: readonly Group[], values: Float64Array, at: number, now: Float64Array, from: number, before: Float64Array,
  first: Float64Array | undefined, perSecond: number, baseHz: number) {
  for (const { derivation, outputs, inputs } of groups) {
    const count = outputs.length;
    switch (derivation) {
      case 'busFrequency': case 'frequencyDeviation': {
        // Network tiles and traces read one quantity in element order: contiguous doubles, no per-bus objects.
        const base = derivation === 'busFrequency' ? baseHz : 0, scale = perSecond / turn;
        for (let k = 0; k < count; k++) {
          const angle = inputs[k]!;
          values[at + outputs[k]!] = base + wrapped(now[from + angle]! - before[angle]!) * scale;
        }
        break;
      }
      case 'rate':
        for (let k = 0; k < count; k++) {
          const input = inputs[k]!;
          values[at + outputs[k]!] = (now[from + input]! - before[input]!) * perSecond;
        }
        break;
      case 'loss':
        for (let k = 0; k < count; k++) values[at + outputs[k]!] = -(now[from + inputs[2 * k]!]! + now[from + inputs[2 * k + 1]!]!);
        break;
      case 'dissipatingEnergy':
        // Each power over the step, its trapezoid's mean, from the first row; the from bus's angle and log voltage across it.
        for (let k = 0; k < count; k++) {
          const p = inputs[4 * k]!, q = inputs[4 * k + 1]!, angle = inputs[4 * k + 2]!, voltage = inputs[4 * k + 3]!;
          const dp = (now[from + p]! + before[p]!) / 2 - first![p]!, dq = (now[from + q]! + before[q]!) / 2 - first![q]!;
          values[at + outputs[k]!] = -(dp * wrapped(now[from + angle]! - before[angle]!) + dq * Math.log(now[from + voltage]! / before[voltage]!)) * perSecond;
        }
        break;
    }
  }
}

/** A run-local, worker-side view of native rows that derives `@` columns. An ordinary solver read takes the original path. */
export class DerivedReader implements ResultReader {
  #layouts = new WeakMap<readonly string[], Layout | null>();
  #nextLayout = 0;
  // Live feed arrays keep their own layouts. Reuse equivalent arrays sent by another view or the State table's next seek.
  #byColumns = new Map<string, Layout>();
  // Two completed immutable packets cover a plot and network following the same signal at slightly different speeds.
  #recent = new Map<string, RowsReply>();
  #pending = new Map<string, Pending>();
  constructor(private reader: ResultReader, private context: DerivedContext) {}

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

  /** One row of every input, at `from`. */
  async #row(layout: Layout, from: number, signal: AbortSignal) {
    const columns = layout.inputs;
    return (await this.reader.rows({ columns, from, count: 1, maxBytes: 8 * (1 + columns.length) }, signal)).samples;
  }

  async #calculate(query: RowsQuery, layout: Layout, count: number, signal: AbortSignal): Promise<RowsReply> {
    // A derived column may read more inputs than it fills: as many rows as asked, within the solver's limit on a read.
    const width = layout.inputs.length;
    const reply = await this.reader.rows({ ...query, columns: layout.inputs, count,
      maxBytes: Math.min(maxReadBytes, count * 8 * (1 + width)) }, signal);
    const { times, first, values: raw } = reply.samples;
    if (!times.length) return { ...reply, samples: { ...reply.samples, columns: query.columns } };

    if (layout.origin && !layout.first) layout.first = first === 0 ? raw.slice(0, width) : Float64Array.from((await this.#row(layout, 0, signal)).values);
    const tail = layout.tail, before = new Float64Array(width);
    let previousTime = -Infinity;
    if (tail?.next === first) {
      before.set(tail.inputs);
      previousTime = tail.time;
    } else if (first > 0) {
      const previous = await this.#row(layout, first - 1, signal);
      if (previous.times.length) { previousTime = previous.times[0]!; before.set(previous.values); }
    }
    const columns = query.columns.length, values = new Float64Array(times.length * columns), { events, baseHz } = this.context;
    let event = after(events, previousTime);
    for (let frame = 0; frame < times.length; frame++) {
      const time = times[frame]!, dt = time - previousTime;
      const crossed = event < events.length && events[event]! <= time;
      while (event < events.length && events[event]! <= time) event++;
      const perSecond = dt > 0 && Number.isFinite(dt) && !crossed ? 1 / dt : NaN;
      const from = frame * width, at = frame * columns;
      for (const [input, output] of layout.direct) values[at + output] = raw[from + input]!;
      derive(layout.groups, values, at, raw, from, before, layout.first, perSecond, baseHz);
      before.set(raw.subarray(from, from + width));
      previousTime = time;
    }
    if (query.from !== undefined) layout.tail = { next: first + times.length, time: previousTime, inputs: before };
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
