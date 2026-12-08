import { Data, Patch, reference } from 'latkit';
import type { Channel } from '@gridkit/library/gridkit';
import { affine, type Basis } from '../domain/measure.js';
import type { Quantity } from './channels.js';
import type { RunResults } from './results.js';

// Each quantity covers one collection and identifies one channel per element in it.
const indices = new WeakMap<Quantity, Map<string, Channel>>();
function byElement(quantity: Quantity) {
  let index = indices.get(quantity);
  if (!index) {
    index = new Map(quantity.channels.map(channel => [channel.element.id, channel]));
    indices.set(quantity, index);
  }
  return index;
}
export function overlap(x: Quantity, y: Quantity) {
  return x.channels[0]?.element.collection === y.channels[0]?.element.collection &&
    x.channels.some(channel => byElement(y).has(channel.element.id));
}

/** A null Y is solver time. Pair by case element, independently of recording order. */
export function pairChannels(x: Quantity, y: Quantity | null) {
  if (!y) return x.channels.map(channel => ({ channel, y: null }));
  if (x.channels[0]?.element.collection !== y.channels[0]?.element.collection) return [];
  const index = byElement(y);
  return x.channels.flatMap(channel => {
    const other = index.get(channel.element.id);
    return other ? [{ channel, y: other.column }] : [];
  });
}

export function canColorChannels(x: Quantity | null, y: Quantity | null, color: Quantity) {
  const primary = x ?? y;
  if (!primary || primary.scope !== color.scope) return false;
  const colors = byElement(color);
  return primary.channels.some(({ element }) => colors.has(element.id) && (!x || !y || byElement(y).has(element.id)));
}

export const coordinatesDataset = 'simulation:coordinates';
// Each point is resident in both the sample and cursor tables, with an edge to the preceding frame.
const maxCoordinatePoints = 1_000_000;
type Extent = readonly [number, number];
interface Chunk { first: number; times: Float64Array }

interface TracePoint { x: number; y: number; t: number; c?: number }

function lastAt(length: number, before: (index: number) => boolean) {
  let lo = 0, hi = length;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1;
    if (before(mid)) lo = mid; else hi = mid;
  }
  return lo;
}

export function between(a: TracePoint, b: TracePoint, f: number): TracePoint {
  if (f <= 0) return a;
  if (f >= 1) return b;
  const mix = (start: number, end: number) => start + f * (end - start);
  return { x: mix(a.x, b.x), y: mix(a.y, b.y), t: mix(a.t, b.t), ...a.c !== undefined && b.c !== undefined && { c: mix(a.c, b.c) } };
}

export class Coordinates {
  readonly source = new Data(coordinatesDataset);
  readonly channels: readonly Channel[];
  extent = $state.raw<{ x: Extent; y: Extent; color?: Extent }>();
  through = $state<number>();
  ready = false;
  tooLarge = $state(false);
  fitRequest = $state(0);
  #abort = new AbortController();
  #chunks: Chunk[] = [];
  #frames = 0;
  #previous: Uint8Array | undefined;

  constructor(readonly x: Quantity | null, readonly y: Quantity | null, results: Pick<RunResults, 'valuesAt' | 'coordinates'>, basis: Basis, at: number | null,
    time: () => number, updated: () => void, failed: (cause: unknown) => void, readonly color: Quantity | null = null) {
    const pairs = x ? pairChannels(x, y) : (y?.channels ?? []).map(channel => ({ channel, y: channel.column }));
    const colorColumns = pairs.map(({ channel }) => color && byElement(color).get(channel.element.id)?.column);

    this.channels = pairs.map(pair => pair.channel);
    const columns = [...new Set([...pairs.flatMap(pair => pair.y ? [pair.channel.column, pair.y] : [pair.channel.column]),
      ...colorColumns.filter((column): column is string => !!column)])];
    const indices = new Map(columns.map((column, i) => [column, i]));
    const xs = pairs.map(pair => x ? indices.get(pair.channel.column)! : -1);
    const cs = colorColumns.map(column => column ? indices.get(column)! : -1);
    const ys = pairs.map(pair => pair.y ? indices.get(pair.y)! : -1);
    this.source.axis('Time', 's').replace('samples', { count: 0 }, { x: [], y: [], time: [], ...color && { color: [] } })
      .replace('segments', { count: 0 }, { a: reference('samples', []), b: reference('samples', []), series: [] })
      .replace('cursor', { count: pairs.length }, { series: xs.map((_, i) => i) });
    const signal = this.#abort.signal;
    const read = async () => {
      const refs = basis !== 'value' && y ? await results.valuesAt(pairs.map(pair => pair.y), at, signal) : null;
      const transforms = refs && Array.from(refs, value => affine(basis, value));
      await results.coordinates(columns, signal, batch => {
        const width = pairs.length, cells = batch.times.length * width;
        if ((this.#frames + batch.times.length) * width > maxCoordinatePoints) {
          this.tooLarge = true;
          this.ready = true;
          this.through = undefined;
          this.close();
          updated();
          return;
        }
        const x = new Float64Array(cells), y = new Float64Array(cells);
        const colors = color ? new Float64Array(cells) : null;
        for (let i = 0; i < cells; i++) {
          const series = i % width, t = Math.floor(i / width), offset = t * columns.length;
          x[i] = xs[series] === -1 ? batch.times[t]! : batch.values[offset + xs[series]!]!;
          if (colors) colors[i] = cs[series] === -1 ? NaN : batch.values[offset + cs[series]!]!;
          const value = ys[series] === -1 ? batch.times[t]! : batch.values[offset + ys[series]!]!;
          const transform = transforms?.[series];
          y[i] = transform ? (value - transform.offset) * transform.scale : value;
        }
        this.#append(batch.times, x, y, colors);
        this.ready ||= this.through! >= time();
        updated();
      });
      this.ready = true;
      updated();
    };
    if (pairs.length) void read().catch(cause => { if (!signal.aborted) failed(cause); });
  }

  #append(times: Float64Array, x: Float64Array, y: Float64Array, colors: Float64Array | null) {
    const width = this.channels.length, start = this.#frames * width;
    const ids: number[] = [], edges: number[] = [], from: number[] = [], series: number[] = [];
    let [xmin, xmax] = this.extent?.x ?? [Infinity, -Infinity];
    let [ymin, ymax] = this.extent?.y ?? [Infinity, -Infinity];
    let [cmin, cmax] = this.extent?.color ?? [Infinity, -Infinity];
    const valid = this.#previous ?? new Uint8Array(width);
    for (let i = 0; i < x.length; i++) {
      const row = i % width, xx = x[i]!, yy = y[i]!, finite = Number.isFinite(xx) && Number.isFinite(yy);
      ids.push(start + i);
      if (finite) {
        xmin = Math.min(xmin, xx); xmax = Math.max(xmax, xx); ymin = Math.min(ymin, yy); ymax = Math.max(ymax, yy);
        const c = colors?.[i];
        if (c !== undefined && Number.isFinite(c)) { cmin = Math.min(cmin, c); cmax = Math.max(cmax, c); }
        if (valid[row]) { edges.push(start + i); from.push(start + i - width); series.push(row); }
      }
      valid[row] = Number(finite);
    }
    const time = Float64Array.from({ length: x.length }, (_, i) => times[Math.floor(i / width)]!);
    const values = { x, y, time, ...colors && { color: colors } };
    const patch = new Patch().set('samples', ids, values).append('cursor', times, values);
    if (edges.length) patch.set('segments', edges, { a: reference('samples', from), b: reference('samples', edges), series });
    this.source.apply(patch);
    this.#previous = valid;
    this.#chunks.push({ first: this.#frames, times });
    this.#frames += times.length;
    if (xmin <= xmax) this.extent = { x: [xmin, xmax], y: [ymin, ymax], ...cmin <= cmax && { color: [cmin, cmax] } };
    this.through = times.at(-1);
  }

  /** The two endpoints of a picked segment retain their original solver timestamps. */
  point(id: number) {
    const width = this.channels.length, frame = Math.floor(id / width);
    const chunk = this.#chunks[lastAt(this.#chunks.length, i => this.#chunks[i]!.first <= frame)]!;
    const value = (field: string) => Number(this.source.get('samples', id, field) ?? NaN);
    return { x: value('x'), y: value('y'), t: chunk.times[frame - chunk.first]!, ...this.color && { c: value('color') } };
  }

  at(series: number, time: number): TracePoint | null {
    if (!this.#frames) return null;
    const chunk = this.#chunks[lastAt(this.#chunks.length, i => this.#chunks[i]!.times[0]! <= time)]!;
    const frame = chunk.first + lastAt(chunk.times.length, i => chunk.times[i]! <= time);
    const id = frame * this.channels.length + series, a = this.point(id);
    if (time <= a.t || frame + 1 === this.#frames) return a;
    const b = this.point(id + this.channels.length);
    return between(a, b, (time - a.t) / (b.t - a.t));
  }
  stop() { this.#abort.abort(); }
  close() { this.stop(); this.#chunks = []; this.#frames = 0; this.source.destroy(); }
}
