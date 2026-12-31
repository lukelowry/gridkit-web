import { SolverError } from './engine.js';

export type TimeRange = readonly [number, number];

// OPFS's synchronous access, which the DOM library leaves to workers.
declare global {
  interface FileSystemSyncAccessHandle {
    read(into: Uint8Array, options: { at: number }): number;
    write(from: Uint8Array, options: { at: number }): number;
    truncate(size: number): void;
    close(): void;
  }
  interface FileSystemFileHandle { createSyncAccessHandle(): Promise<FileSystemSyncAccessHandle> }
}

/** A file of rows, read and written by position, as OPFS's sync access handles are. */
export interface Blocks {
  read(into: Uint8Array, at: number): number;
  write(from: Uint8Array, at: number): number;
  /** Refuses, before any is written, more bytes than it can hold. */
  reserve(bytes: number): void;
}

/** One committed revision: readers take it, and the writer replaces it once its rows are written. */
interface Extent { readonly rows: number; readonly start: number; readonly end: number }
/** What a revision covers, once it holds a row. */
export const timeRange = ({ rows, start, end }: Extent): TimeRange | null => rows ? [start, end] : null;

const bytes = (values: Float64Array) => new Uint8Array(values.buffer, values.byteOffset, values.byteLength);

/** A CSV field holds a comma, quote or line break only within quotes. */
const quoted = (name: string) => /[",\r\n]/.test(name) ? `"${name.replaceAll('"', '""')}"` : name;

/** 17 significant digits for an exact FP64 round trip. */
function real(value: number) {
  if (Number.isNaN(value)) return 'NaN';
  if (!Number.isFinite(value)) return value > 0 ? '+Inf' : '-Inf';
  const [mantissa, exponent = ''] = value.toExponential(16).split('e');
  return `${Object.is(value, -0) ? '-' : ''}${mantissa}e${exponent[0]}${exponent.slice(1).padStart(2, '0')}`;
}

/** The rows written at a time: as many as fit. */
const chunkBytes = 4 << 20;
/** The most bytes one read touches, unless a row is larger. */
const maxReadBytes = 16 << 20;

/** What a read takes of one block: `reach` columns from its `low`, going to consecutive places from `to`, or each `from` to its own `into`. */
interface Span {
  readonly first: number;
  readonly size: number;
  readonly low: number;
  readonly reach: number;
  readonly to: number;
  readonly from: Int32Array;
  readonly into: Int32Array;
}

/**
 * FP64 samples in chunks of whole rows. A chunk holds each block of columns in turn, row by row, so reading a block touches
 * nothing else. The newest chunk stays in memory, where readers following the run find it.
 */
export class RowStore {
  extent: Extent = { rows: 0, start: 0, end: 0 };
  /** The columns in a row, after time. */
  readonly width: number;
  readonly #blocks: readonly { readonly first: number; readonly size: number }[];
  readonly #file: Blocks;
  readonly #capacity: number;
  /** The chunk in memory, and its first row. */
  readonly #chunk: Float64Array;
  #held = 0;
  #times = new Float64Array(0);
  #plans = new WeakMap<Int32Array, { readonly spans: readonly Span[]; readonly gaps: boolean }>();

  /** `sizes` counts the columns in each block. */
  constructor(sizes: readonly number[], file: Blocks) {
    let width = 0;
    this.#blocks = sizes.map(size => ({ first: (width += size) - size, size }));
    this.width = width;
    this.#file = file;
    this.#capacity = Math.max(1, Math.floor(chunkBytes / (8 * width)));
    this.#chunk = new Float64Array(this.#capacity * width);
  }

  /** Commits whole rows of [t, columns…]: a reader sees them all, or none. */
  append(rows: Float64Array) {
    if (!rows.length) return;
    const stride = this.width + 1, previous = this.extent, capacity = this.#capacity, chunk = this.#chunk;
    if (rows.length % stride) throw new SolverError('output', 'The recording has an incomplete row.');
    const total = previous.rows + rows.length / stride;
    if (total > this.#times.length) {
      const times = new Float64Array(Math.max(total, 256, this.#times.length * 2));
      times.set(this.#times);
      this.#times = times;
    }
    let { start, end } = previous;
    if (!previous.rows) start = end = rows[0]!;
    for (let i = 0; i < rows.length; i += stride) {
      const t = rows[i]!;
      if (!Number.isFinite(t)) throw new SolverError('output', 'The recording has an invalid time.');
      if (t < end) throw new SolverError('output', 'The recording\'s times are not ordered.');
      this.#times[previous.rows + i / stride] = end = t;
    }
    for (let row = previous.rows, at = 1; row < total;) {
      const within = row % capacity, count = Math.min(capacity - within, total - row);
      if (!within) this.#held = row;
      for (const { first, size } of this.#blocks) {
        let from = at + first, to = capacity * first + within * size;
        for (let i = 0; i < count; i++, from += stride, to += size) {
          // A typed-array copy costs more than a few values do.
          if (size < 16) for (let j = 0; j < size; j++) chunk[to + j] = rows[from + j]!;
          else chunk.set(rows.subarray(from, from + size), to);
        }
      }
      row += count;
      at += count * stride;
      if (row % capacity === 0 && this.#file.write(bytes(chunk), this.#held * this.width * 8) !== chunk.byteLength)
        throw new SolverError('output', 'The recording could not be kept.');
    }
    this.extent = { rows: total, start, end };
  }

  /** Groups `columns` by block once, however they are ordered. */
  #plan(columns: Int32Array) {
    const kept = this.#plans.get(columns);
    if (kept) return kept;
    const blocks = this.#blocks, owners = new Int32Array(columns.length).fill(-1), counts = new Int32Array(blocks.length);
    let owner = 0, gaps = false;
    for (let i = 0; i < columns.length; i++) {
      const column = columns[i]!;
      if (column < 0) { gaps = true; continue; }
      if (column >= this.width) throw new SolverError('invalid', 'This run did not record that column.');
      while (column < blocks[owner]!.first) owner--;
      while (column >= blocks[owner]!.first + blocks[owner]!.size) owner++;
      owners[i] = owner;
      counts[owner]!++;
    }
    const taken = new Map<number, { from: Int32Array; into: Int32Array; filled: number }>();
    for (let i = 0; i < columns.length; i++) {
      const block = owners[i]!;
      if (block < 0) continue;
      let span = taken.get(block);
      if (!span) taken.set(block, span = { from: new Int32Array(counts[block]!), into: new Int32Array(counts[block]!), filled: 0 });
      span.from[span.filled] = columns[i]! - blocks[block]!.first;
      span.into[span.filled++] = i;
    }
    const spans = Array.from(taken, ([block, { from, into }]): Span => {
      const low = from.reduce((a, b) => Math.min(a, b)), high = from.reduce((a, b) => Math.max(a, b));
      const ordered = from.every((column, i) => column === from[0]! + i && into[i] === into[0]! + i);
      return { ...blocks[block]!, low, reach: high - low + 1, to: ordered ? into[0]! : -1, from: from.map(column => column - low), into };
    });
    const plan = { spans, gaps };
    this.#plans.set(columns, plan);
    return plan;
  }

  /** The rows one read of `columns` may take, which bounds the bytes it touches. */
  readCapacity(columns: Int32Array) {
    return Math.max(1, Math.floor(maxReadBytes / (8 * this.#plan(columns).spans.reduce((n, { size }) => n + size, 1))));
  }

  /** `count` rows from `first`: their times, then their values of `columns`, time-major. */
  read(first: number, count: number, columns: Int32Array): Float64Array<ArrayBuffer> {
    const across = columns.length, out = new Float64Array(count * (1 + across)), capacity = this.#capacity;
    out.set(this.#times.subarray(first, first + count));
    const { spans, gaps } = this.#plan(columns);
    if (gaps) out.fill(NaN, count);
    let scratch = new Float64Array(0);
    for (let row = first; row < first + count;) {
      const within = row % capacity, n = Math.min(capacity - within, first + count - row), chunk = row - within;
      for (const { first: block, size, low, reach, to, from, into } of spans) {
        const length = (n - 1) * size + reach, base = capacity * block + within * size + low;
        // Whole blocks of a one-block read need no rearranging.
        const whole = to === 0 && reach === size && size === across;
        let dest = count + (row - first) * across, source = this.#chunk, start = base;
        if (chunk !== this.#held) {
          if (!whole && scratch.length < length) scratch = new Float64Array(length);
          source = whole ? out.subarray(dest, dest + length) : scratch.subarray(0, length);
          start = 0;
          if (this.#file.read(bytes(source), (chunk * this.width + base) * 8) !== source.byteLength)
            throw new SolverError('internal', 'The recording could not be read.');
          if (whole) continue;
        }
        if (whole) out.set(source.subarray(start, start + length), dest);
        else for (let i = 0; i < n; i++, start += size, dest += across) {
          if (to >= 0) out.set(source.subarray(start, start + reach), dest + to);
          else for (let j = 0; j < from.length; j++) out[dest + into[j]!] = source[start + from[j]!]!;
        }
      }
      row += n;
    }
    return out;
  }

  /** Last row at or before the time, clamped to the start of this revision. */
  rowAt(view: Extent, at: number) {
    if (!view.rows || at < view.start) return 0;
    if (at >= view.end) return view.rows - 1;
    let low = 0, high = view.rows;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (this.#times[middle]! > at) high = middle; else low = middle + 1;
    }
    return Math.max(0, low - 1);
  }

  /** Stream CSV from the recorded samples without keeping a second copy. */
  *csv(view: Extent, names: Iterable<string>): Generator<Uint8Array<ArrayBuffer>> {
    const encoder = new TextEncoder(), { width } = this, all = Int32Array.from({ length: width }, (_, column) => column);
    yield encoder.encode(['t', ...Array.from(names, quoted)].join(',') + '\n');
    const batch = Math.max(1, Math.floor((1 << 20) / ((width + 1) * 8)));
    for (let first = 0; first < view.rows; first += batch) {
      const rows = Math.min(batch, view.rows - first), values = this.read(first, rows, all);
      let text = '';
      for (let row = 0; row < rows; row++) {
        text += real(values[row]!);
        for (let j = 0; j < width; j++) text += `,${real(values[rows + row * width + j]!)}`;
        text += '\n';
      }
      yield encoder.encode(text);
    }
  }
}
