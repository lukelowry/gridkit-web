import { isTerminal, type ResultReader, type RowsQuery, type RowsReply } from 'solver';
import { LiveRows, type RowFile } from 'solver/recording';
import { clock, continuous, eventTimes, sameTime, type Instant } from './time.js';
import { rowReader } from './derived-reader.js';
import { errorMeasures, type ErrorMeasure } from '../domain/signals.js';

export interface Tolerance { readonly absolute: number; readonly relative: number }
export interface ComparisonPlan {
  readonly reference: string[];
  readonly candidate: string[];
  readonly interval: number | null;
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
  readonly comparedSeconds: number;
  readonly excludedSeconds: number;
  /** Intervals for which the recordings do not support a complete comparison. */
  readonly issue: 'gap' | 'insufficient' | 'discontinuity' | null;
  readonly rmse: number;
  readonly bias: number;
  readonly first: number;
  readonly through: number;
}

interface Point extends Instant {
  before: Float64Array;
  after: Float64Array;
  tail: boolean;
}
const paired = (p: Point) => p.before !== p.after;

/** Settle an instant only after the next distinct time, even across packets. */
async function* points(reader: ResultReader, columns: string[], events: readonly number[], budget: number, signal: AbortSignal) {
  const read = rowReader(reader, columns, budget), locate = clock(events);
  let pending: Point | undefined;
  for (let from = 0; ;) {
    const { state, rows, samples: { times, values } } = await read({ from, wait: true }, signal);
    signal.throwIfAborted();
    for (let i = 0; i < times.length; i++) {
      const instant = locate(times[i]!);
      const sample = values.subarray(i * columns.length, (i + 1) * columns.length);
      if (pending) {
        if (instant.time < pending.time) throw new Error('Invalid solver time.');
        if (instant.time === pending.time) { pending.after = sample; continue; }
        pending.tail = i === times.length - 1 && !isTerminal(state);
        yield pending;
      }
      pending = { ...instant, before: sample, after: sample, tail: false };
    }
    from += times.length;
    if (isTerminal(state) && from >= rows) break;
  }
  if (pending) yield pending;
}

const wrap = (x: number) => Math.atan2(Math.sin(x), Math.cos(x));
const Kind = { Sample: 0, Boundary: 1, Gap: 2 } as const;

function sampleAt(p: Point | undefined, q: Point, t: number, before: boolean, angle: boolean) {
  if (sameTime(t, q.time)) {
    const row = before ? q.before : q.after;
    return (i: number) => row[i]!;
  }
  if (!p || !continuous(p, q, paired(p), paired(q))) return;
  const fraction = (t - p.time) / (q.time - p.time);
  return (i: number) => {
    const value = p.after[i]!, delta = q.before[i]! - value;
    return value + (angle ? wrap(delta) : delta) * fraction;
  };
}

/** Merge the common interval, recording an ordered pair of rows at a two-sided switch. */
async function* align(candidate: ResultReader, reference: ResultReader, plan: ComparisonPlan, budget: number,
  signal: AbortSignal, events: readonly number[]) {
  const { angle, anchor, interval } = plan, width = plan.candidate.length;
  if (!width || width !== plan.reference.length || anchor !== null && (!angle || anchor < 0 || anchor >= width))
    throw new Error('No matching channels.');
  const a = points(candidate, plan.candidate, events, budget, signal);
  const b = points(reference, plan.reference, events, budget, signal);
  let [left, right] = await Promise.all([a.next(), b.next()]);
  let previousA: Point | undefined, previousB: Point | undefined;
  const stride = 1 + 2 * width, capacity = Math.max(1, Math.min(4096, Math.floor(budget / (8 * stride))));
  const rows = new Float64Array(capacity * stride), kinds = new Uint8Array(capacity);
  let count = 0, through = NaN, skippedMissing = 0;
  function flush() {
    const block = { rows: rows.subarray(0, count * stride), kinds: kinds.subarray(0, count), skippedMissing };
    count = skippedMissing = 0;
    return block;
  }
  function skip(t: number, kind: number) {
    const offset = count * stride;
    kinds[count++] = kind;
    rows[offset] = t;
    rows.fill(NaN, offset + 1, offset + stride);
  }
  // Boundary markers are not missing samples. Still report any invalid native values they replace.
  function missingAt(p: Point) {
    for (const value of p.before) if (!Number.isFinite(value)) skippedMissing++;
    if (paired(p)) for (const value of p.after) if (!Number.isFinite(value)) skippedMissing++;
  }
  const gap = (p: Point | undefined, q: Point) => p && interval !== null &&
    q.time > p.time + interval && !sameTime(q.time, p.time + interval);

  while (!left.done && !right.done) {
    signal.throwIfAborted();
    const x = left.value, y = right.value;
    const t = Math.min(x.time, y.time), useA = sameTime(x.time, t), useB = sameTime(y.time, t);
    if ((useA || previousA) && (useB || previousB)) {
      const both = useA && useB && paired(x) && paired(y);
      const boundary = useA && (x.event || paired(x)) || useB && (y.event || paired(y));
      const missing = gap(previousA, x) || gap(previousB, y);
      // A switch or a gap may be entirely between rows of both recordings.
      const lastEvent = events[(useA ? x : y).segment - 1];
      if (missing && through < t && useA && useB) {
        skip((through + t) / 2, Kind.Gap);
        if (count === capacity) yield flush();
      } else if (lastEvent !== undefined && lastEvent > through) {
        skip(lastEvent, Kind.Boundary);
        if (count === capacity) yield flush();
      }
      if (boundary && !both) {
        if (useA) missingAt(x);
        if (useB) missingAt(y);
      }
      for (let side = both ? 0 : 1; side <= 1; side++) {
        const readA = sampleAt(previousA, x, t, side === 0, angle);
        const readB = sampleAt(previousB, y, t, side === 0, angle);
        if (missing && !(useA && useB)) skip(t, Kind.Gap);
        else if (!readA || !readB || boundary && !both) skip(t, Kind.Boundary);
        else {
          const offset = count * stride;
          kinds[count++] = Kind.Sample;
          rows[offset] = t;
          const originA = anchor === null ? 0 : readA(anchor), originB = anchor === null ? 0 : readB(anchor);
          for (let i = 0; i < width; i++) {
            const value = readA(i) - originA, raw = readB(i) - originB;
            rows[offset + 1 + 2 * i] = angle ? wrap(value - raw) : value - raw;
            rows[offset + 2 + 2 * i] = angle ? wrap(raw) : raw;
          }
        }
        if (count === capacity) yield flush();
      }
      through = t;
    }
    if (count && (useA && x.tail || useB && y.tail)) yield flush();
    if (useA) { previousA = x; left = await a.next(); }
    if (!left.done && useB) { previousB = y; right = await b.next(); }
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
  const events = eventTimes(plan.events);
  const before = new Float64Array(width).fill(NaN);
  let first = NaN, through = NaN, maximum = -Infinity, at = NaN, worst = -1, violations = 0;
  let samples = 0, missing = 0, comparedSeconds = 0, excludedSeconds = 0, squared = 0, integral = 0;
  let previous: number = Kind.Sample, segment = 0, lastCompared = -1;
  let issue: Statistics['issue'] = null;
  try {
    for await (const { rows, kinds, skippedMissing } of align(candidate, reference, plan, budget, signal, events)) {
      signal.throwIfAborted();
      missing += skippedMissing;
      for (let offset = 0; offset < rows.length; offset += stride) {
        const kind = kinds[offset / stride]!, t = rows[offset]!, dt = t - through;
        if (!Number.isFinite(first)) first = t;
        if (kind === Kind.Gap) issue = 'gap';
        if (dt > 0 && kind !== Kind.Gap && previous !== Kind.Gap && (kind === Kind.Boundary || previous === Kind.Boundary))
          excludedSeconds += dt;
        // A whole segment cannot be excused as an ambiguous event boundary.
        while (segment < events.length && events[segment]! < t) {
          if (events[segment]! > first && lastCompared !== segment) issue ??= 'insufficient';
          segment++;
        }
        through = t;
        previous = kind;
        if (kind !== Kind.Sample) { before.fill(NaN); continue; }
        let integrated = 0;
        for (let i = 0; i < width; i++) {
          const d = rows[offset + 1 + 2 * i]!, base = rows[offset + 2 + 2 * i]!, old = before[i]!;
          before[i] = d;
          if (!Number.isFinite(d)) { missing++; continue; }
          samples++;
          if (Math.abs(d) > maximum) { maximum = Math.abs(d); at = t; worst = i; }
          if (margin(d, base, tolerance) > 0) violations++;
          if (dt > 0 && Number.isFinite(old)) {
            if (plan.angle && Math.abs(d - old) > Math.PI) { issue ??= 'discontinuity'; continue; }
            integrated++;
            integral += dt * (old + d) / 2;
            squared += dt * (old * old + old * d + d * d) / 3;
          }
        }
        if (integrated) {
          comparedSeconds += dt * (integrated / width);
          lastCompared = segment;
        }
      }
      if (kept) { kept.store!.append(rows); kept.publish(); }
      const seconds = comparedSeconds * width;
      yield { maximum, worst, at, violations, samples, missing, first, through, comparedSeconds, excludedSeconds,
        issue: issue ?? (lastCompared === segment ? null : 'insufficient'),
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
    const count = Math.min(available, this.recording().readCapacity(reads), Math.max(1, Math.floor(query.maxBytes / (8 * (1 + reads.length)))));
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
