import { maxReadBytes } from '../results.js';
import { SolverError, type TimeRange } from '../solver.js';

// OPFS's synchronous access, which the DOM library leaves to workers.
declare global {
  interface FileSystemSyncAccessHandle {
    read(into: Uint8Array, options: { at: number }): number;
    write(from: Uint8Array, options: { at: number }): number;
    close(): void;
  }
  interface FileSystemFileHandle { createSyncAccessHandle(): Promise<FileSystemSyncAccessHandle> }
}

/** A file of rows, read and written by position, as OPFS's sync access handles are. */
export interface Blocks {
  read(into: Uint8Array, at: number): number;
  write(from: Uint8Array, at: number): number;
}
/** A row file and how it goes: closed and removed, which frees its lock. */
export interface RowFile {
  readonly file: Blocks;
  remove(): Promise<void>;
}

/** One committed revision: readers take it, and the writer replaces it once its rows are written. */
interface Extent { readonly rows: number; readonly start: number; readonly end: number }
/** What a revision covers, once it holds a row. */
export const timeRange = ({ rows, start, end }: Extent): TimeRange | null => rows ? [start, end] : null;

export const expired = () => new SolverError('expired', 'This simulation has expired.');
const invalid = (message: string) => new SolverError('invalid', message);
const bytes = (values: Float64Array) => new Uint8Array(values.buffer, values.byteOffset, values.byteLength);

/** 17 significant digits for an exact FP64 round trip. */
function real(value: number) {
  if (Number.isNaN(value)) return 'NaN';
  if (!Number.isFinite(value)) return value > 0 ? '+Inf' : '-Inf';
  const [mantissa, exponent = ''] = value.toExponential(16).split('e');
  return `${Object.is(value, -0) ? '-' : ''}${mantissa}e${exponent[0]}${exponent.slice(1).padStart(2, '0')}`;
}

// Keep a sparse lookup from monopolizing the solver worker between cancellation checks.
const maxReads = 64;
const pageValues = 4096 / Float64Array.BYTES_PER_ELEMENT;

function consecutive(columns: readonly number[]) {
  const first = columns[0];
  return first !== undefined && columns.every((column, i) => column === first + i) ? first : -1;
}

function projection(columns: readonly number[], stride: number) {
  const c = columns.length, offset = consecutive(columns);
  const rows = { kind: 'rows' as const, offset, capacity: Math.max(1, Math.floor(maxReadBytes / (8 * stride))) };
  if (!c || c * 2 >= stride - 1) return rows;
  // GridKit groups each output by device class. Only trade a batch for per-row reads if we skip a page per row.
  if (offset >= 0) {
    if (c + pageValues >= stride) return rows;
    const capacity = Math.max(1, Math.floor(Math.min(maxReads, maxReadBytes / (8 * c))));
    return { kind: 'group' as const, offset, capacity };
  }
  // Merge adjacent requests up to a page apart, preserving the caller's column order.
  const order = Uint32Array.from(columns, (_, i) => i).sort((a, b) => columns[a]! - columns[b]!);
  const spans: { low: number; width: number; begin: number; end: number }[] = [];
  let cost = 0, longest = 0;
  for (let i = 0; i < c;) {
    const begin = i, low = columns[order[i++]!]!;
    while (i < c && columns[order[i]!]! - columns[order[i - 1]!]! <= pageValues) i++;
    const width = columns[order[i - 1]!]! - low + 1;
    if (spans.length === maxReads) return rows;
    spans.push({ low, width, begin, end: i });
    cost += width + pageValues;
    longest = Math.max(longest, width);
  }
  if (cost >= stride && (spans.length > 1 || longest * 2 >= stride)) return rows;
  const capacity = Math.max(1, Math.floor(Math.min(maxReads / spans.length, maxReadBytes / (8 * cost))));
  return { kind: 'spans' as const, order, spans, longest, capacity };
}

/** Interleaved FP64 rows of [t, columns…] for both recorded and derived samples. */
export class RowStore {
  readonly columns: readonly string[];
  extent: Extent = { rows: 0, start: 0, end: 0 };
  readonly #index = new Map<string, number>();
  readonly #width: number;
  readonly #file: Blocks;
  #times = new Float64Array(0);
  // Only the last narrow projection is kept. Appends do not invalidate committed rows.
  #slice: { first: number; count: number; columns: readonly number[]; data: Float64Array } | undefined;
  #selections = new WeakMap<readonly string[], readonly number[]>();
  #plans = new WeakMap<readonly number[], ReturnType<typeof projection>>();
  // One bounded projection of the newest samples. Historical reads always have the FP64 file.
  #live: { columns: readonly number[]; offset: number; capacity: number; first: number; values: Float64Array } | undefined;
  #shut = false;

  constructor(columns: readonly string[], file: Blocks) {
    this.columns = columns;
    this.#width = columns.length;
    columns.forEach((name, index) => this.#index.set(name, index));
    if (this.#index.size !== columns.length || this.#index.has('') || this.#index.has('t'))
      throw new SolverError('protocol', 'Invalid recording columns.');
    this.#file = file;
  }

  /** A follower reuses its column selection until a mapping changes. */
  follow(columns: readonly number[]) {
    if (!columns.length || this.#live?.columns === columns) return;
    const capacity = Math.min(2048, Math.floor((4 << 20) / (8 * columns.length)));
    this.#live = capacity ? { columns, offset: consecutive(columns), capacity, first: this.extent.rows, values: new Float64Array(capacity * columns.length) } : undefined;
  }

  /** Commits whole rows: a reader sees them all, or none. */
  append(rows: Float64Array) {
    if (this.#shut) throw expired();
    if (!rows.length) return;
    const stride = this.#width + 1, previous = this.extent;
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
    if (this.#file.write(bytes(rows), previous.rows * stride * 8) !== rows.byteLength) throw new SolverError('output', 'The recording could not be kept.');
    const live = this.#live;
    if (live) {
      const { columns, offset, values, capacity } = live;
      live.first = Math.max(live.first, total - capacity);
      for (let row = Math.max(previous.rows, live.first); row < total; row++) {
        const at = (row - previous.rows) * stride + 1, dest = (row % capacity) * columns.length;
        if (offset >= 0) values.set(rows.subarray(at + offset, at + offset + columns.length), dest);
        else for (let i = 0; i < columns.length; i++) values[dest + i] = rows[at + columns[i]!]!;
      }
    }
    this.extent = { rows: total, start, end };
  }

  /** Whole rows from `row`, as many as `into` holds. */
  #load(into: Float64Array, row: number, offset = 0) {
    if (this.#shut) throw expired();
    if (this.#file.read(bytes(into), (row * (this.#width + 1) + offset) * 8) !== into.byteLength) throw new SolverError('internal', 'The recording could not be read.');
  }

  column(name: string) {
    const column = this.#index.get(name);
    if (column === undefined) throw invalid(`This run did not record ${name}.`);
    return column;
  }

  /** Each named column once, by index; an unknown or repeated name is refused by name. */
  selection(names: readonly string[]): readonly number[] {
    const cached = this.#selections.get(names);
    if (cached) return cached;
    const seen = new Set<string>();
    const columns = names.map(name => {
      const column = this.column(name);
      if (seen.has(name)) throw invalid(`Choose each column once: ${name}.`);
      seen.add(name);
      return column;
    });
    this.#selections.set(names, columns);
    return columns;
  }

  #plan(columns: readonly number[]) {
    let plan = this.#plans.get(columns);
    if (plan === undefined) {
      plan = projection(columns, this.#width + 1);
      this.#plans.set(columns, plan);
    }
    return plan;
  }

  /** Bound synchronous work by storage reads and bytes touched, even for sparse projections. */
  readCapacity(columns: readonly number[]) {
    return this.#plan(columns).capacity;
  }

  /** `count` rows from `first`: their times, then their values of `columns`, time-major. Whole rows are read a batch at a time. */
  read(first: number, count: number, columns: readonly number[]): Float64Array<ArrayBuffer> {
    if (this.#shut) throw expired();
    const stride = this.#width + 1, c = columns.length, out = new Float64Array(count * (1 + c));
    out.set(this.#times.subarray(first, first + count));
    if (!c || !count) return out;
    const live = this.#live;
    if (live && live.columns === columns && first >= live.first && first + count <= this.extent.rows) {
      const start = first % live.capacity, n = Math.min(count, live.capacity - start);
      out.set(live.values.subarray(start * c, (start + n) * c), count);
      if (n < count) out.set(live.values.subarray(0, (count - n) * c), count + n * c);
      return out;
    }
    const plan = this.#plan(columns);
    if (plan.kind === 'group') {
      for (let i = 0, at = count; i < count; i++, at += c)
        this.#load(out.subarray(at, at + c), first + i, plan.offset + 1);
      return out;
    }
    if (plan.kind === 'spans') {
      const kept = this.#slice;
      if (kept && first >= kept.first && first + count <= kept.first + kept.count &&
          kept.columns.length === c && columns.every((col, i) => kept.columns[i] === col)) {
        const start = (first - kept.first) * c;
        out.set(kept.data.subarray(start, start + count * c), count);
        return out;
      }

      const { order, spans, longest } = plan;
      const scratch = new Float64Array(longest);
      for (const { low, width, begin, end } of spans) {
        const slice = scratch.subarray(0, width);
        for (let i = 0, at = count; i < count; i++, at += c) {
          this.#load(slice, first + i, low + 1);
          for (let j = begin; j < end; j++) {
            const index = order[j]!;
            out[at + index] = slice[columns[index]! - low]!;
          }
        }
      }
      if (count > 1 && out.byteLength <= 1 << 20)
        this.#slice = { first, count, columns, data: out.slice(count) };
      return out;
    }
    const { offset } = plan;
    const batch = Math.max(1, Math.floor((1 << 20) / (8 * stride))), buffer = new Float64Array(Math.min(batch, count) * stride);
    for (let done = 0; done < count;) {
      const n = Math.min(batch, count - done), rows = buffer.subarray(0, n * stride);
      this.#load(rows, first + done);
      for (let i = 0, row = 0, at = count + done * c; i < n; i++, row += stride, at += c) {
        if (offset >= 0) out.set(rows.subarray(row + 1 + offset, row + 1 + offset + c), at);
        else for (let j = 0; j < c; j++) out[at + j] = rows[row + 1 + columns[j]!]!;
      }
      done += n;
    }
    return out;
  }

  /** Last row at or before the time, clamped to the start of this revision. */
  rowAt(view: Extent, at: number) {
    if (this.#shut) throw expired();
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
  *csv(view: Extent): Generator<Uint8Array<ArrayBuffer>> {
    const encoder = new TextEncoder(), width = this.#width, all = this.columns.map((_, index) => index);
    yield encoder.encode(`t,${this.columns.join(',')}\n`);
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

  /** Refuses every read and write from here on; the file closes as its recording is removed. */
  retire() {
    this.#shut = true;
    this.#times = new Float64Array(0);
    this.#slice = undefined;
    this.#live = undefined;
  }
}
