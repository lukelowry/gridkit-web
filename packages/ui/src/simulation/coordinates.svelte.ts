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

export const coordinatesDataset = 'simulation:coordinates';
type Extent = readonly [number, number];
interface Chunk { first: number; times: Float64Array }

export class Coordinates {
  readonly source = new Data(coordinatesDataset);
  readonly channels: readonly Channel[];
  extent = $state.raw<{ x: Extent; y: Extent }>();
  through = $state<number>();
  ready = false;
  fitRequest = $state(0);
  #abort = new AbortController();
  #chunks: Chunk[] = [];
  #frames = 0;
  #previous: Uint8Array | undefined;

  constructor(readonly x: Quantity, readonly y: Quantity | null, results: Pick<RunResults, 'valuesAt' | 'coordinates'>, basis: Basis, at: number | null,
    time: () => number, updated: () => void, failed: (cause: unknown) => void) {
    const pairs = pairChannels(x, y);
    this.channels = pairs.map(pair => pair.channel);
    const columns = [...new Set(pairs.flatMap(pair => pair.y ? [pair.channel.column, pair.y] : [pair.channel.column]))];
    const indices = new Map(columns.map((column, i) => [column, i]));
    const xs = pairs.map(pair => indices.get(pair.channel.column)!);
    const ys = pairs.map(pair => pair.y ? indices.get(pair.y)! : -1);
    this.source.axis('Time', 's').replace('samples', { count: 0 }, { x: [], y: [], time: [] })
      .replace('segments', { count: 0 }, { a: reference('samples', []), b: reference('samples', []), series: [], value: [] })
      .replace('cursor', { count: pairs.length }, { series: xs.map((_, i) => i) });
    const signal = this.#abort.signal;
    const read = async () => {
      const refs = basis !== 'value' && y ? await results.valuesAt(pairs.map(pair => pair.y), at, signal) : null;
      const transforms = refs && Array.from(refs, value => affine(basis, value));
      await results.coordinates(columns, signal, batch => {
        const width = pairs.length, cells = batch.times.length * width;
        const x = new Float64Array(cells), y = new Float64Array(cells);
        for (let i = 0; i < cells; i++) {
          const series = i % width, t = Math.floor(i / width), offset = t * columns.length;
          x[i] = batch.values[offset + xs[series]!]!;
          const value = ys[series] === -1 ? batch.times[t]! : batch.values[offset + ys[series]!]!;
          const transform = transforms?.[series];
          y[i] = transform ? (value - transform.offset) * transform.scale : value;
        }
        this.#append(batch.times, x, y);
        this.ready ||= this.through! >= time();
        updated();
      });
      this.ready = true;
      updated();
    };
    if (pairs.length) void read().catch(cause => { if (!signal.aborted) failed(cause); });
  }

  #append(times: Float64Array, x: Float64Array, y: Float64Array) {
    const width = this.channels.length, start = this.#frames * width;
    const ids: number[] = [], edges: number[] = [], from: number[] = [], series: number[] = [], colors: number[] = [];
    let [xmin, xmax] = this.extent?.x ?? [Infinity, -Infinity];
    let [ymin, ymax] = this.extent?.y ?? [Infinity, -Infinity];
    const valid = this.#previous ?? new Uint8Array(width);
    for (let i = 0; i < x.length; i++) {
      const row = i % width, xx = x[i]!, yy = y[i]!, finite = Number.isFinite(xx) && Number.isFinite(yy);
      ids.push(start + i);
      if (finite) {
        xmin = Math.min(xmin, xx); xmax = Math.max(xmax, xx); ymin = Math.min(ymin, yy); ymax = Math.max(ymax, yy);
        if (valid[row]) { edges.push(start + i); from.push(start + i - width); series.push(row); colors.push(yy); }
      }
      valid[row] = Number(finite);
    }
    const time = Float64Array.from({ length: x.length }, (_, i) => times[Math.floor(i / width)]!);
    const patch = new Patch().set('samples', ids, { x, y, time })
      .append('cursor', times, { x, y, time });
    if (edges.length) patch.set('segments', edges, { a: reference('samples', from), b: reference('samples', edges), series, value: colors });
    this.source.apply(patch);
    this.#previous = valid;
    this.#chunks.push({ first: this.#frames, times });
    this.#frames += times.length;
    if (xmin <= xmax) this.extent = { x: [xmin, xmax], y: [ymin, ymax] };
    this.through = times.at(-1);
  }

  /** The two endpoints of a picked segment retain their original solver timestamps. */
  point(id: number) {
    const width = this.channels.length, frame = Math.floor(id / width);
    let lo = 0, hi = this.#chunks.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.#chunks[mid]!.first <= frame) lo = mid; else hi = mid;
    }
    const chunk = this.#chunks[lo]!;
    return { x: Number(this.source.get('samples', id, 'x')), y: Number(this.source.get('samples', id, 'y')),
      t: chunk.times[frame - chunk.first]! };
  }
  stop() { this.#abort.abort(); }
  close() { this.stop(); this.source.destroy(); }
}
