import { isTerminal, maxReadBytes, type ResultReader, type RowsQuery, type RowsReply } from '@gridkit/solver';
import { derivedOutputs, frequencyLagSeconds, type DerivedContext, type DerivedName } from './derived.js';

const turn = 2 * Math.PI;
/** What a derived column reads: one of the derived outputs, or the rate of a column. */
type Derivation = DerivedName | 'rate';
const arity = new Map<string, number>([...derivedOutputs.map(({ output, inputs }) => [output, inputs.length] as const), ['rate', 1]]);
/** Inputs index the native row, or the filtered bus deviations for the two frequency outputs. */
interface Group { readonly derivation: Derivation; readonly outputs: Int32Array; readonly inputs: Int32Array }
/** The state just before row `next`. A seek works on its own copy while other reads are in flight. */
interface Cursor { next: number; time: number; inputs: Float64Array; lag: Float64Array }
const copyCursor = (state: Cursor): Cursor => ({ ...state, inputs: state.inputs.slice(), lag: state.lag.slice() });
interface FrequencyHistory { angles: Int32Array; checkpoints: Map<number, Cursor>; stride: number; limit: number }
interface Layout {
  readonly id: number;
  /** The run's columns these read, each once. */
  readonly inputs: readonly string[];
  readonly direct: readonly (readonly [number, number])[];
  readonly groups: readonly Group[];
  /** Whether any reads its inputs' first row, which `first` keeps once read. */
  readonly origin: boolean;
  first?: Float64Array;
  tail?: Cursor;
  /** One filter per distinct bus angle, shared by absolute frequency and deviation. */
  readonly frequency?: FrequencyHistory;
}
interface Pending { controller: AbortController; users: number; reply: Promise<RowsReply> }

/** Compile each feed's columns once. Derived columns and the columns they read share one native read. */
function layoutOf(columns: readonly string[], id: number): Layout {
  const inputs = new Map<string, number>(), direct: [number, number][] = [];
  const groups = new Map<Derivation, { outputs: number[]; inputs: number[] }>();
  const angles = new Map<number, number>();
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
    for (const name of names) {
      const index = input(name);
      if (derivation === 'busFrequency' || derivation === 'frequencyDeviation') {
        if (!angles.has(index)) angles.set(index, angles.size);
        group.inputs.push(angles.get(index)!);
      } else group.inputs.push(index);
    }
  });
  return { id, inputs: [...inputs.keys()], direct, origin: groups.has('dissipatingEnergy'),
    ...angles.size && { frequency: { angles: Int32Array.from(angles.keys()), checkpoints: new Map<number, Cursor>(), stride: 256,
      limit: Math.max(1, Math.min(16, Math.floor(maxReadBytes / (8 * (inputs.size + angles.size))))) } },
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

/** Space checkpoints farther apart as the run grows, keeping retained memory bounded. */
function checkpoint(history: FrequencyHistory, state: Cursor) {
  if (state.next % history.stride || history.checkpoints.has(state.next)) return;
  while (history.checkpoints.size >= history.limit) {
    history.stride *= 2;
    for (const row of history.checkpoints.keys()) if (row % history.stride) history.checkpoints.delete(row);
    if (state.next % history.stride) return;
  }
  history.checkpoints.set(state.next, copyCursor(state));
}

/**
 * Writes one frame of each group's columns into `values` at `at`, from its inputs in `now` at `from`, the frame `before`, and
 * the first row `first`. A step lasting `perSecond` reciprocal seconds; NaN where there is none to read.
 */
function derive(groups: readonly Group[], values: Float64Array, at: number, now: Float64Array, from: number, before: Float64Array,
  first: Float64Array | undefined, perSecond: number, baseHz: number, frequency: Float64Array) {
  for (const { derivation, outputs, inputs } of groups) {
    const count = outputs.length;
    switch (derivation) {
      case 'busFrequency': case 'frequencyDeviation': {
        // Network tiles and traces read one quantity in element order: contiguous doubles, no per-bus objects.
        const base = derivation === 'busFrequency' ? baseHz : 0;
        for (let k = 0; k < count; k++) values[at + outputs[k]!] = base + frequency[inputs[k]!]!;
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
  #firstInterval: number | undefined;
  constructor(private reader: ResultReader, private context: DerivedContext) {}

  /** Row ending the first positive interval without switching. All stepped outputs share its time. */
  async firstInterval(column: string, maxBytes: number, signal: AbortSignal): Promise<number> {
    if (this.#firstInterval !== undefined) return this.#firstInterval;
    const input = this.#layout([column])!.inputs[0]!;
    const { events } = this.context;
    let previous = Infinity;
    for (let from = 0; ;) {
      const { samples, state, rows } = await this.reader.rows({ columns: [input], from, wait: true, maxBytes: Math.min(maxBytes, 128) }, signal);
      for (const [index, time] of samples.times.entries()) {
        if (time > previous && (events[after(events, previous)] ?? Infinity) > time)
          return this.#firstInterval = from + index;
        previous = time;
      }
      from += samples.times.length;
      if (from >= rows && isTerminal(state)) return this.#firstInterval = -1;
    }
  }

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
    const state = await this.#before(layout, first, signal);
    const columns = query.columns.length, values = new Float64Array(times.length * columns);
    this.#advance(layout, state, reply.samples, columns, values);
    if (query.from !== undefined || layout.frequency) layout.tail = state;
    return { ...reply, samples: { first, times, columns: query.columns, values } };
  }

  async #before(layout: Layout, first: number, signal: AbortSignal): Promise<Cursor> {
    const { tail, frequency, inputs } = layout;
    if (tail?.next === first) return copyCursor(tail);
    const start = (): Cursor => ({ next: 0, time: -Infinity, inputs: new Float64Array(inputs.length),
      lag: new Float64Array(frequency?.angles.length ?? 0) });
    if (!first) return start();
    if (!frequency) {
      const previous = await this.#row(layout, first - 1, signal);
      const state = start();
      state.next = first;
      state.time = previous.times[0] ?? -Infinity;
      state.inputs.set(previous.values);
      return state;
    }
    // Recover the exact filter history for a seek, including a first read made late in the run.
    let nearest = tail && tail.next <= first ? tail : undefined;
    for (const saved of frequency.checkpoints.values())
      if (saved.next <= first && saved.next > (nearest?.next ?? 0)) nearest = saved;
    const state = nearest ? copyCursor(nearest) : start();
    while (state.next < first) {
      signal.throwIfAborted();
      const count = first - state.next;
      const { samples } = await this.reader.rows({ columns: inputs, from: state.next, count,
        maxBytes: Math.min(maxReadBytes, count * 8 * (1 + inputs.length)) }, signal);
      if (!samples.times.length || samples.first !== state.next) throw new Error('Could not read the bus frequency history.');
      this.#advance(layout, state, samples, 0);
    }
    return state;
  }

  #advance(layout: Layout, state: Cursor, { times, values: raw }: RowsReply['samples'], columns: number, values?: Float64Array) {
    const { events, baseHz } = this.context, width = layout.inputs.length, { frequency } = layout;
    const measured = new Float64Array(state.lag.length);
    let event = after(events, state.time);
    for (let frame = 0; frame < times.length; frame++) {
      const time = times[frame]!, dt = time - state.time;
      const crossed = event < events.length && events[event]! <= time;
      while (event < events.length && events[event]! <= time) event++;
      const perSecond = dt > 0 && Number.isFinite(dt) && !crossed ? 1 / dt : NaN;
      const from = frame * width, at = frame * columns;
      if (frequency) {
        // Exact first-order response to the mean angular rate over this recorded interval.
        const gain = -Math.expm1(-dt / frequencyLagSeconds);
        for (let k = 0; k < frequency.angles.length; k++) {
          const input = frequency.angles[k]!;
          const rate = wrapped(raw[from + input]! - state.inputs[input]!) * perSecond / turn;
          // Keep the last filter state through a gap. No frequency is measured across it.
          if (Number.isFinite(rate)) {
            state.lag[k]! += gain * (rate - state.lag[k]!);
            measured[k] = state.lag[k]!;
          } else measured[k] = NaN;
        }
      }
      if (values) {
        for (const [input, output] of layout.direct) values[at + output] = raw[from + input]!;
        derive(layout.groups, values, at, raw, from, state.inputs, layout.first, perSecond, baseHz, measured);
      }
      state.inputs.set(raw.subarray(from, from + width));
      state.time = time;
      state.next++;
      if (frequency) checkpoint(frequency, state);
    }
  }
  close() {
    for (const { controller } of this.#pending.values()) controller.abort();
    this.#pending.clear();
    this.#recent.clear();
    this.#byColumns.clear();
    this.reader.close();
  }
}
