import { Patch } from 'latkit';
import { isTerminal, type ResultReader } from 'solver';
import { rowReader } from './derived-reader.js';

export type ErrorMeasure = 'signed' | 'absolute' | 'relative';
export interface Tolerance { readonly absolute: number; readonly relative: number }
export interface ComparisonPlan {
  readonly reference: string[];
  readonly candidate: string[];
  readonly events: readonly number[];
  readonly angle: boolean;
  /** Index of the common reference bus in the matched columns. */
  readonly anchor: number | null;
  readonly tolerance: Tolerance;
  /** Validation only needs statistics. */
  readonly measure: ErrorMeasure | null;
  readonly tables: readonly { name: string; width: number }[];
  readonly grouped: boolean;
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
export interface ComparisonBatch { bytes: Uint8Array | null; stats: Statistics }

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
export async function* compare(candidate: ResultReader, reference: ResultReader, plan: ComparisonPlan, budget: number,
  signal: AbortSignal): AsyncGenerator<ComparisonBatch> {
  const { tolerance, measure, angle, anchor, grouped, tables } = plan;
  const width = tables.reduce((n, table) => n + table.width, 0);
  if (!width || width !== plan.candidate.length || width !== plan.reference.length ||
      anchor !== null && (!angle || anchor < 0 || anchor >= width))
    throw new Error('No matching channels.');
  const events = [...plan.events].sort((a, b) => a - b);
  const a = points(candidate, plan.candidate, budget, signal), b = points(reference, plan.reference, budget, signal);
  let [left, right] = await Promise.all([a.next(), b.next()]);
  let previousA: Point | undefined, previousB: Point | undefined;
  const before = new Float64Array(width).fill(NaN);
  const rowBytes = grouped ? 8 + 12 * tables.length : 8 * tables.length + 4 * width;
  const capacity = Math.max(1, Math.min(4096, Math.floor(budget / rowBytes)));
  const times = new Float64Array(capacity);
  const buffers = !measure ? [] : grouped ? [Object.fromEntries(['least', 'greatest', 'mean'].map(field =>
    [field, new Float32Array(capacity * tables.length)]))] :
    tables.map(table => ({ error: new Float32Array(capacity * table.width) }));
  let first = NaN, through = NaN, maximum = -Infinity, at = NaN, worst = -1, violations = 0;
  let count = 0, samples = 0, missing = 0, seconds = 0, squared = 0, integral = 0, event = 0;
  function flush(): ComparisonBatch {
    const patch = measure && new Patch();
    buffers.forEach((fields, i) => {
      const end = count * (grouped ? tables.length : tables[i]!.width);
      patch!.append(tables[i]!.name, times.subarray(0, count), Object.fromEntries(Object.entries(fields).map(([key, values]) =>
        [key, values.subarray(0, end)])));
    });
    count = 0;
    return { bytes: patch ? patch.toBytes() : null, stats: { maximum, worst, at, violations, samples, missing, seconds, first, through,
      rmse: Math.sqrt(squared / seconds), bias: integral / seconds } };
  }
  while (!left.done && !right.done) {
    signal.throwIfAborted();
    const x = left.value, y = right.value, t = Math.min(x.time, y.time);
    const prior = x.time === t ? previousB : previousA;
    if (x.time === y.time || prior) {
      while (event < events.length && events[event]! < t) event++;
      const last = events[event - 1] ?? -Infinity, next = events[event] ?? Infinity;
      const boundary = next === t || x.time === t && x.duplicate || y.time === t && y.duplicate;
      const dt = last > through ? 0 : t - through;
      const sample = (p: Point | undefined, q: Point, i: number) => {
        if (boundary) return NaN;
        if (q.time === t) return q.values[i]!;
        if (!p || p.duplicate || q.duplicate || p.time <= last || q.time >= next) return NaN;
        const v = p.values[i]!, delta = q.values[i]! - v;
        return v + (angle ? wrap(delta) : delta) * ((t - p.time) / (q.time - p.time));
      };
      if (!Number.isFinite(first)) first = t;
      // Without a solver row on the boundary, break the line between the two sides.
      if (measure && last > through) {
        times[count] = last;
        for (const index of buffers.keys()) {
          const n = grouped ? tables.length : tables[index]!.width;
          for (const field of Object.values(buffers[index]!)) field.fill(NaN, count * n, (count + 1) * n);
        }
        if (++count === capacity) yield flush();
      }
      times[count] = through = t;
      const originA = anchor === null ? 0 : sample(previousA, x, anchor);
      const originB = anchor === null ? 0 : sample(previousB, y, anchor);
      let column = 0;
      for (const [index, table] of tables.entries()) {
        const fields: Record<string, Float32Array> | undefined = buffers[grouped ? 0 : index];
        let low = Infinity, high = -Infinity, sum = 0, n = 0;
        for (let k = 0; k < table.width; k++, column++) {
          const value = sample(previousA, x, column) - originA, raw = sample(previousB, y, column) - originB;
          const base = angle ? wrap(raw) : raw;
          const error = angle ? wrap(value - raw) : value - raw, magnitude = Math.abs(error);
          const old = before[column]!;
          before[column] = error;
          if (Number.isFinite(error)) {
            samples++;
            if (magnitude > maximum) { maximum = magnitude; at = t; worst = column; }
            if (magnitude > tolerance.absolute + tolerance.relative * Math.abs(base)) violations++;
            if (dt > 0 && Number.isFinite(old) && !(angle && Math.abs(error - old) > Math.PI)) {
              // Exact integrals of a linear difference and its square, independent of output density.
              seconds += dt;
              integral += dt * (old + error) / 2;
              squared += dt * (old * old + old * error + error * error) / 3;
            }
          } else missing++;
          if (!fields) continue;
          const shown = measure === 'signed' ? error : measure === 'absolute' ? magnitude :
            base ? 100 * magnitude / Math.abs(base) : NaN;
          if (fields.error) fields.error[count * table.width + k] = shown;
          else if (Number.isFinite(shown)) { low = Math.min(low, shown); high = Math.max(high, shown); sum += shown; n++; }
        }
        if (fields?.mean) {
          const cell = count * tables.length + index;
          fields.least![cell] = n ? low : NaN;
          fields.greatest![cell] = n ? high : NaN;
          fields.mean[cell] = sum / n;
        }
      }
      if (++count === capacity) yield flush();
    }
    if (count && (x.time === t && x.tail || y.time === t && y.tail)) yield flush();
    if (x.time === t) { previousA = x; left = await a.next(); }
    if (!left.done && y.time === t) { previousB = y; right = await b.next(); }
  }
  if (count) yield flush();
}
