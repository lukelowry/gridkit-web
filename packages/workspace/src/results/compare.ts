import { isTerminal, LiveRows, type ResultReader, type RowFile, type RowsQuery, type RowsReply } from 'solver';
import { rowReader } from './derived-reader.js';
import { errorMeasures, type ErrorMeasure } from '../domain/signals.js';

export interface Tolerance { readonly absolute: number; readonly relative: number }
export interface ComparisonPlan {
  readonly reference: string[];
  readonly candidate: string[];
  readonly events: readonly number[];
  readonly angle: boolean;
  /** Index of the common reference bus in the matched columns. */
  readonly anchor: number | null;
}
export interface Statistics {
  readonly maximum: number;
  readonly worst: number;
  readonly at: number;
  readonly violations: number;
  readonly samples: number;
  readonly missing: number;
  readonly seconds: number;
  readonly rmse: number;
  readonly bias: number;
  readonly first: number;
  readonly through: number;
}

type Point = { time: number; values: Float64Array; tail: boolean; duplicate: boolean };
/** A timestamp is settled only after the next distinct time or end of stream. */
async function* points(reader: ResultReader, columns: string[], budget: number, signal: AbortSignal) {
  const read = rowReader(reader, columns, budget);
  let pending: Point | undefined;
  for (let from = 0; ;) {
    const { state, rows, samples: { times, values } } = await read({ from, wait: true }, signal);
    signal.throwIfAborted();
    for (let i = 0; i < times.length; i++) {
      const time = times[i]!;
      if (!Number.isFinite(time) || pending && time < pending.time) throw new Error('Invalid solver time.');
      const duplicate = pending?.time === time;
      if (pending && !duplicate) {
        pending.tail = i === times.length - 1 && !isTerminal(state);
        yield pending;
      }
      pending = { time, duplicate, tail: false, values: values.subarray(i * columns.length, (i + 1) * columns.length) };
    }
    from += times.length;
    if (isTerminal(state) && from >= rows) break;
  }
  if (pending) yield pending;
}

const wrap = (x: number) => Math.atan2(Math.sin(x), Math.cos(x));

/** Merge both grids in time order. Never interpolate through a switching event or across a gap. */
export async function* align(candidate: ResultReader, reference: ResultReader, plan: ComparisonPlan, budget: number,
  signal: AbortSignal) {
  const { angle, anchor } = plan;
  const width = plan.candidate.length;
  if (!width || width !== plan.reference.length ||
      anchor !== null && (!angle || anchor < 0 || anchor >= width))
    throw new Error('No matching channels.');
  const events = [...plan.events].sort((a, b) => a - b);
  const a = points(candidate, plan.candidate, budget, signal), b = points(reference, plan.reference, budget, signal);
  let [left, right] = await Promise.all([a.next(), b.next()]);
  let previousA: Point | undefined, previousB: Point | undefined;
  // Each row holds time, then signed difference and reference for each matched element.
  const stride = 1 + 2 * width, capacity = Math.max(1, Math.min(4096, Math.floor(budget / (8 * stride))));
  const rows = new Float64Array(capacity * stride), breaks = new Uint8Array(capacity);
  let count = 0, event = 0, through = NaN;
  function flush() {
    const block = { rows: rows.subarray(0, count * stride), breaks: breaks.subarray(0, count) };
    count = 0;
    return block;
  }
  while (!left.done && !right.done) {
    signal.throwIfAborted();
    const x = left.value, y = right.value, t = Math.min(x.time, y.time);
    const prior = x.time === t ? previousB : previousA;
    if (x.time === y.time || prior) {
      while (event < events.length && events[event]! < t) event++;
      const last = events[event - 1] ?? -Infinity, next = events[event] ?? Infinity;
      const boundary = next === t || x.time === t && x.duplicate || y.time === t && y.duplicate;
      const sample = (p: Point | undefined, q: Point, i: number) => {
        if (boundary) return NaN;
        if (q.time === t) return q.values[i]!;
        if (!p || p.duplicate || q.duplicate || p.time <= last || q.time >= next) return NaN;
        const v = p.values[i]!, delta = q.values[i]! - v;
        return v + (angle ? wrap(delta) : delta) * ((t - p.time) / (q.time - p.time));
      };
      if (last > through) {
        breaks[count] = 1;
        rows[count * stride] = last;
        rows.fill(NaN, count * stride + 1, (count + 1) * stride);
        if (++count === capacity) yield flush();
      }
      const offset = count * stride;
      breaks[count] = 0;
      rows[offset] = through = t;
      const originA = anchor === null ? 0 : sample(previousA, x, anchor);
      const originB = anchor === null ? 0 : sample(previousB, y, anchor);
      for (let i = 0; i < width; i++) {
        const value = sample(previousA, x, i) - originA, raw = sample(previousB, y, i) - originB;
        rows[offset + 1 + 2 * i] = angle ? wrap(value - raw) : value - raw;
        rows[offset + 2 + 2 * i] = angle ? wrap(raw) : raw;
      }
      if (++count === capacity) yield flush();
    }
    if (count && (x.time === t && x.tail || y.time === t && y.tail)) yield flush();
    if (x.time === t) { previousA = x; left = await a.next(); }
    if (!left.done && y.time === t) { previousB = y; right = await b.next(); }
  }
  if (count) yield flush();
}

const margin = (d: number, base: number, tolerance: Tolerance) =>
  Math.abs(d) - (tolerance.absolute + tolerance.relative * Math.abs(base));

export function project(d: number, base: number, measure: ErrorMeasure, tolerance: Tolerance) {
  switch (measure) {
    case 'signed': return d;
    case 'absolute': return Math.abs(d);
    case 'relative': return base ? 100 * Math.abs(d) / Math.abs(base) : NaN;
    case 'margin': return margin(d, base, tolerance);
  }
}

/** A report alone streams blocks directly. An interactive consumer also keeps the aligned rows for seeking. */
export async function* compare(candidate: ResultReader, reference: ResultReader, plan: ComparisonPlan, tolerance: Tolerance,
  budget: number, signal: AbortSignal, kept?: PairRows): AsyncGenerator<Statistics> {
  const width = plan.candidate.length, stride = 2 * width + 1;
  const before = new Float64Array(width).fill(NaN);
  let first = NaN, through = NaN, maximum = -Infinity, at = NaN, worst = -1, violations = 0;
  let samples = 0, missing = 0, seconds = 0, squared = 0, integral = 0;
  try {
    for await (const { rows, breaks } of align(candidate, reference, plan, budget, signal)) {
      signal.throwIfAborted();
      for (let offset = 0; offset < rows.length; offset += stride) {
        if (breaks[offset / stride]) { before.fill(NaN); continue; }
        const t = rows[offset]!, dt = t - through;
        if (!Number.isFinite(first)) first = t;
        through = t;
        for (let i = 0; i < width; i++) {
          const d = rows[offset + 1 + 2 * i]!, base = rows[offset + 2 + 2 * i]!, old = before[i]!;
          before[i] = d;
          if (!Number.isFinite(d)) { missing++; continue; }
          samples++;
          if (Math.abs(d) > maximum) { maximum = Math.abs(d); at = t; worst = i; }
          if (margin(d, base, tolerance) > 0) violations++;
          if (dt > 0 && Number.isFinite(old) && !(plan.angle && Math.abs(d - old) > Math.PI)) {
            seconds += dt;
            integral += dt * (old + d) / 2;
            squared += dt * (old * old + old * d + d * d) / 3;
          }
        }
      }
      if (kept) { kept.store!.append(rows); kept.publish(); }
      yield { maximum, worst, at, violations, samples, missing, seconds, first, through,
        rmse: Math.sqrt(squared / seconds), bias: integral / seconds };
    }
    kept?.publish('completed');
  } finally {
    if (kept && !kept.ended) kept.publish('failed');
  }
}

export const projectionColumn = (i: number, measure: ErrorMeasure, tolerance: Tolerance) =>
  measure === 'margin' ? [i, measure, tolerance.absolute, tolerance.relative].join(':') : i + ':' + measure;

/** One clock per ordered pair and quantity. All projections use the same Float64 backing rows. */
export class PairRows extends LiveRows implements ResultReader {
  #plans = new WeakMap<readonly string[], ReturnType<PairRows['projection']>>();
  constructor(file: RowFile, private width: number) {
    super(file);
    this.begin(Array.from({ length: 2 * width }, (_, i) => String(i)));
  }

  private projection(columns: readonly string[]) {
    const positions = new Map<number, number>();
    const take = (column: number) => {
      if (!positions.has(column)) positions.set(column, positions.size);
      return positions.get(column)!;
    };
    const fields = columns.map(column => {
      const [index, key, absolute, relative] = column.split(':'), i = Number(index);
      if (!Number.isInteger(i) || i < 0 || i >= this.width || !key || !Object.hasOwn(errorMeasures, key))
        throw new Error('Unknown comparison column.');
      const d = take(2 * i), b = key === 'relative' || key === 'margin' ? take(2 * i + 1) : d;
      return { d, b, measure: key as ErrorMeasure, tolerance: { absolute: Number(absolute), relative: Number(relative) } };
    });
    return { fields, reads: [...positions.keys()] };
  }

  async rows(query: RowsQuery, signal?: AbortSignal): Promise<RowsReply> {
    const { columns } = query;
    let plan = this.#plans.get(columns);
    if (!plan) this.#plans.set(columns, plan = this.projection(columns));
    const { first, count: available, ...revision } = await this.window(query, signal);
    const { fields, reads } = plan;
    const count = Math.min(available, Math.max(1, Math.floor(query.maxBytes / (8 * (1 + reads.length)))));
    const raw = this.recording().read(first, count, reads), times = raw.subarray(0, count);
    const values = new Float64Array(count * columns.length);
    for (let r = 0; r < count; r++) for (let i = 0; i < fields.length; i++) {
      const { d, b, measure, tolerance } = fields[i]!, start = count + r * reads.length;
      values[r * columns.length + i] = project(raw[start + d]!, raw[start + b]!, measure, tolerance);
    }
    return { ...revision, samples: { first, columns, times, values } };
  }

  #scan = 0;
  async violations(tolerance: Tolerance, budget: number) {
    const scan = ++this.#scan;
    const store = this.recording(), columns = store.columns.map((_, i) => i);
    const capacity = Math.max(1, Math.floor(budget / (8 * (columns.length + 1))));
    let violations = 0, started = performance.now();
    for (let from = 0; from < store.extent.rows; from += capacity) {
      if (scan !== this.#scan || this.retired) throw new DOMException('Comparison changed.', 'AbortError');
      const count = Math.min(capacity, store.extent.rows - from);
      const raw = store.read(from, count, columns);
      for (let i = count; i < raw.length; i += 2) if (margin(raw[i]!, raw[i + 1]!, tolerance) > 0) violations++;
      if (from + count < store.extent.rows && performance.now() - started > 12) {
        await new Promise(resolve => setTimeout(resolve, 0));
        started = performance.now();
      }
    }
    return violations;
  }
  close() { return this.retire(); }
}
