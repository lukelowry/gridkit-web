import { isTerminal, maxReadBytes, type ResultReader, type RowsQuery, type RowsReply } from '@gridkit/solver';
import { derivedOutputs, frequencyLagSeconds, type DerivedContext, type DerivedName } from './derived.js';

const turn = 2 * Math.PI;
/** What a derived column reads: one of the derived outputs, or the rate of a column. */
type Derivation = DerivedName | 'rate';
const arity = new Map<string, number>([...derivedOutputs.map(({ output, inputs }) => [output, inputs.length] as const), ['rate', 1]]);
/**
 * Inputs index the native row, or the filtered bus deviations for the two frequency outputs. A rate or dissipating energy flow
 * holds its outputs' last measures from `slot` on.
 */
interface Group { readonly derivation: Derivation; readonly outputs: Int32Array; readonly inputs: Int32Array; readonly slot: number }
/**
 * The state just before row `next`: the inputs there, each frequency filter's output, each held output's last measure, and
 * whether any step before was measured. A seek works on its own copy while other reads are in flight.
 */
interface Cursor { next: number; time: number; measured: boolean; inputs: Float64Array; lag: Float64Array; held: Float64Array }
const copyCursor = (state: Cursor): Cursor => ({ ...state, inputs: state.inputs.slice(), lag: state.lag.slice(), held: state.held.slice() });
interface FrequencyHistory { angles: Int32Array; checkpoints: Map<number, Cursor>; stride: number; limit: number }
interface Layout {
  readonly id: number;
  /** How many columns a read of it fills. */
  readonly columns: number;
  /** The run's columns these read, each once. */
  readonly inputs: readonly string[];
  readonly direct: readonly (readonly [number, number])[];
  readonly groups: readonly Group[];
  /** How many outputs hold their last measure. */
  readonly held: number;
  /** Whether any output reads a frame against the one before, and so remembers what came before. */
  readonly stepped: boolean;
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
  let held = 0;
  const compiled = [...groups].map(([derivation, group]): Group => {
    const slot = held;
    if (derivation === 'rate' || derivation === 'dissipatingEnergy') held += group.outputs.length;
    return { derivation, outputs: Int32Array.from(group.outputs), inputs: Int32Array.from(group.inputs), slot };
  });
  return { id, columns: columns.length, inputs: [...inputs.keys()], direct, groups: compiled, held, stepped: angles.size > 0 || held > 0,
    origin: groups.has('dissipatingEnergy'),
    ...angles.size && { frequency: { angles: Int32Array.from(angles.keys()), checkpoints: new Map<number, Cursor>(), stride: 256,
      limit: Math.max(1, Math.min(16, Math.floor(maxReadBytes / (8 * (inputs.size + angles.size))))) } } };
}

/** A cursor before row `next` that has read nothing: every filter and held output at rest. */
const start = (layout: Layout, next: number): Cursor => ({ next, time: -Infinity, measured: false, inputs: new Float64Array(layout.inputs.length),
  lag: new Float64Array(layout.frequency?.angles.length ?? 0), held: new Float64Array(layout.held) });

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
 * A held output's value at a frame: what it measures over the step into it, or across a step it cannot measure, what it last did.
 * A missing input measures nothing.
 */
const hold = (held: Float64Array, slot: number, value: number, perSecond: number) =>
  Number.isNaN(perSecond) ? held[slot]! : Number.isNaN(value) ? value : (held[slot] = value);

/**
 * Writes one frame of each group's columns into `values` at `at`, from its inputs in `now` at `from`, the frame `before`, and
 * the first row `first`. A step lasting `perSecond` reciprocal seconds, NaN where it cannot be measured; `held`, each held
 * output's last measure.
 */
function derive(groups: readonly Group[], values: Float64Array, at: number, now: Float64Array, from: number, before: Float64Array,
  first: Float64Array | undefined, perSecond: number, baseHz: number, frequency: Float64Array, held: Float64Array) {
  for (const { derivation, outputs, inputs, slot } of groups) {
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
          values[at + outputs[k]!] = hold(held, slot + k, (now[from + input]! - before[input]!) * perSecond, perSecond);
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
          values[at + outputs[k]!] = hold(held, slot + k,
            -(dp * wrapped(now[from + angle]! - before[angle]!) + dq * Math.log(now[from + voltage]! / before[voltage]!)) * perSecond, perSecond);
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
    const state = await this.#before(layout, first, signal);
    const values = new Float64Array(times.length * layout.columns);
    this.#advance(layout, state, reply.samples, values);
    if (query.from !== undefined || layout.stepped) layout.tail = state;
    return { ...reply, samples: { first, times, columns: query.columns, values } };
  }

  /** The cursor before row `first`, recovering as much of what came before as its outputs remember. */
  async #before(layout: Layout, first: number, signal: AbortSignal): Promise<Cursor> {
    const { tail, frequency } = layout;
    if (tail?.next === first) return copyCursor(tail);
    // Plain columns and losses remember nothing, and nothing comes before the first row.
    if (!layout.stepped || !first) return start(layout, first);
    if (frequency) {
      // A filter remembers its whole history: replay it from the nearest checkpoint, including for a first read made late in the run.
      let nearest = tail && tail.next <= first ? tail : undefined;
      for (const saved of frequency.checkpoints.values())
        if (saved.next <= first && saved.next > (nearest?.next ?? 0)) nearest = saved;
      return this.#replay(layout, nearest ? copyCursor(nearest) : start(layout, 0), first, signal);
    }
    // A held output remembers only its last measured step: replay from far enough back to see one.
    for (let back = 2; ; back *= 2) {
      const state = await this.#replay(layout, start(layout, Math.max(0, first - back)), first, signal);
      if (state.measured || back >= first) return state;
    }
  }

  /** Advances `state` through the rows before `until`. */
  async #replay(layout: Layout, state: Cursor, until: number, signal: AbortSignal) {
    const { inputs } = layout;
    while (state.next < until) {
      signal.throwIfAborted();
      const count = until - state.next;
      const { samples } = await this.reader.rows({ columns: inputs, from: state.next, count,
        maxBytes: Math.min(maxReadBytes, count * 8 * (1 + inputs.length)) }, signal);
      if (!samples.times.length || samples.first !== state.next) throw new Error('Could not read what came before the rows asked for.');
      this.#advance(layout, state, samples);
    }
    return state;
  }

  /**
   * Advances `state` through `samples`, writing each frame's columns into `values`. A replay writes none, though held outputs
   * still take each step. A step across a scheduled event, or of no positive length, is not measured.
   */
  #advance(layout: Layout, state: Cursor, { times, values: raw }: RowsReply['samples'], values?: Float64Array) {
    const { events, baseHz } = this.context, width = layout.inputs.length, { frequency, columns } = layout;
    const filtered = new Float64Array(state.lag.length), out = values ?? (layout.held ? new Float64Array(columns) : undefined);
    let event = after(events, state.time);
    for (let frame = 0; frame < times.length; frame++) {
      const time = times[frame]!, dt = time - state.time;
      const crossed = event < events.length && events[event]! <= time;
      while (event < events.length && events[event]! <= time) event++;
      const perSecond = dt > 0 && Number.isFinite(dt) && !crossed ? 1 / dt : NaN;
      if (!Number.isNaN(perSecond)) state.measured = true;
      const from = frame * width, at = values ? frame * columns : 0;
      if (frequency) {
        // Exact first-order response to the mean angular rate over this recorded interval.
        const gain = -Math.expm1(-dt / frequencyLagSeconds);
        for (let k = 0; k < frequency.angles.length; k++) {
          const input = frequency.angles[k]!, angle = raw[from + input]!;
          const rate = wrapped(angle - state.inputs[input]!) * perSecond / turn;
          // The filter starts at rest and holds its output through a step it cannot measure; only a missing angle has none.
          if (Number.isFinite(rate)) state.lag[k]! += gain * (rate - state.lag[k]!);
          filtered[k] = Number.isNaN(angle) ? NaN : state.lag[k]!;
        }
      }
      if (out) {
        for (const [input, output] of layout.direct) out[at + output] = raw[from + input]!;
        derive(layout.groups, out, at, raw, from, state.inputs, layout.first, perSecond, baseHz, filtered, state.held);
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
