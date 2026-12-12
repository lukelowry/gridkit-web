import { SolverError, type TimeRange } from './index.js';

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
export interface Extent { readonly rows: number; readonly start: number; readonly end: number }
/** What a revision covers, once it holds a row. */
export const timeRange = ({ rows, start, end }: Extent): TimeRange | null => rows ? [start, end] : null;

export const expired = () => new SolverError('expired', 'This simulation has expired.');
const invalid = (message: string) => new SolverError('invalid', message);
const bytes = (values: Float64Array) => new Uint8Array(values.buffer, values.byteOffset, values.byteLength);

/** `value` as Go's strconv writes it at 17 significant digits, as the solver service's CSV has it. */
function real(value: number) {
  if (Number.isNaN(value)) return 'NaN';
  if (!Number.isFinite(value)) return value > 0 ? '+Inf' : '-Inf';
  const [mantissa, exponent = ''] = value.toExponential(16).split('e');
  return `${Object.is(value, -0) ? '-' : ''}${mantissa}e${exponent[0]}${exponent.slice(1).padStart(2, '0')}`;
}

/** Rows of [t, columns…] as FP64 in one file: the solver service's store in this page, and the rows the app derives of a run. */
export class Store {
  readonly columns: readonly string[];
  extent: Extent = { rows: 0, start: 0, end: 0 };
  readonly #index = new Map<string, number>();
  readonly #width: number;
  readonly #file: Blocks;
  #time = new Float64Array(1);
  #selection: { names: readonly string[]; columns: readonly number[] } | undefined;
  #shut = false;

  constructor(columns: readonly string[], file: Blocks) {
    this.columns = columns;
    this.#width = columns.length;
    columns.forEach((name, index) => this.#index.set(name, index));
    this.#file = file;
  }

  /** Commits whole rows: a reader sees them all, or none. */
  append(rows: Float64Array) {
    if (this.#shut) throw expired();
    if (!rows.length) return;
    const stride = this.#width + 1, previous = this.extent;
    if (rows.length % stride) throw new SolverError('output', 'The recording has an incomplete row.');
    let { start, end } = previous;
    if (!previous.rows) start = end = rows[0]!;
    for (let i = 0; i < rows.length; i += stride) {
      const t = rows[i]!;
      if (!Number.isFinite(t)) throw new SolverError('output', 'The recording has an invalid time.');
      if (t < end) throw new SolverError('output', 'The recording\'s times are not ordered.');
      end = t;
    }
    if (this.#file.write(bytes(rows), previous.rows * stride * 8) !== rows.byteLength) throw new SolverError('output', 'The recording could not be kept.');
    this.extent = { rows: previous.rows + rows.length / stride, start, end };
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
    if (this.#selection?.names === names) return this.#selection.columns;
    const seen = new Set<string>();
    const columns = names.map(name => {
      const column = this.column(name);
      if (seen.has(name)) throw invalid(`Choose each column once: ${name}.`);
      seen.add(name);
      return column;
    });
    this.#selection = { names, columns };
    return columns;
  }

  /** `count` rows from `first`: their times, then their values of `columns`, time-major. Whole rows are read a batch at a time. */
  read(first: number, count: number, columns: readonly number[]): Float64Array<ArrayBuffer> {
    const stride = this.#width + 1, c = columns.length, out = new Float64Array(count * (1 + c));
    // A hover or visible table window usually needs only a small slice of a wide row.
    if (count === 1 && c && c * 2 < this.#width) {
      let low = this.#width, high = 0;
      for (const column of columns) { low = Math.min(low, column); high = Math.max(high, column); }
      if ((high - low + 1) * 2 < this.#width) {
        this.#load(out.subarray(0, 1), first);
        const slice = new Float64Array(high - low + 1);
        this.#load(slice, first, low + 1);
        for (let i = 0; i < c; i++) out[i + 1] = slice[columns[i]! - low]!;
        return out;
      }
    }
    const batch = Math.max(1, Math.floor((1 << 20) / (8 * stride))), buffer = new Float64Array(Math.min(batch, count) * stride);
    for (let done = 0; done < count;) {
      const n = Math.min(batch, count - done), rows = buffer.subarray(0, n * stride);
      this.#load(rows, first + done);
      for (let i = 0, row = 0, at = count + done * c; i < n; i++, row += stride, at += c) {
        out[done + i] = rows[row]!;
        for (let j = 0; j < c; j++) out[at + j] = rows[row + 1 + columns[j]!]!;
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
      this.#load(this.#time, middle);
      if (this.#time[0]! > at) high = middle; else low = middle + 1;
    }
    return Math.max(0, low - 1);
  }

  /** The recording as GridKit writes it, in chunks: it is kept once, as numbers. */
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
  }
}

/** Session-only storage for browsers without a working OPFS backend. */
export const sessionStorageBytes = 128 * 1024 * 1024;
export function storageUnavailable(cause: unknown) {
  return cause instanceof DOMException && ['SecurityError', 'NotAllowedError', 'NotSupportedError', 'UnknownError', 'InvalidStateError'].includes(cause.name);
}

function memoryRows(budget: { used: number }): RowFile {
  const blockSize = 64 * 1024, blocks: Uint8Array[] = [];
  let length = 0, closed = false;
  function transfer(bytes: Uint8Array, at: number, write: boolean) {
    if (closed) throw expired();
    const count = write ? bytes.length : Math.max(0, Math.min(bytes.length, length - at));
    const needed = Math.ceil((at + count) / blockSize) - blocks.length;
    if (write && needed > 0) {
      if (budget.used + needed * blockSize > sessionStorageBytes)
        throw new SolverError('storage', 'Browser storage is unavailable and this study exceeds session memory. Shorten the study or record fewer signals.');
      while (blocks.length * blockSize < at + count) { blocks.push(new Uint8Array(blockSize)); budget.used += blockSize; }
    }
    for (let offset = 0; offset < count;) {
      const position = at + offset, block = blocks[Math.floor(position / blockSize)]!, within = position % blockSize;
      const size = Math.min(count - offset, blockSize - within);
      if (write) block.set(bytes.subarray(offset, offset + size), within);
      else bytes.set(block.subarray(within, within + size), offset);
      offset += size;
    }
    if (write) length = Math.max(length, at + count);
    return count;
  }
  return { file: { read: (into, at) => transfer(into, at, false), write: (from, at) => transfer(from, at, true) },
    async remove() { closed = true; budget.used -= blocks.length * blockSize; blocks.length = 0; } };
}

/**
 * Row files under `folder` of the origin's private files, each `rows.bin` in a directory of its own name, opened before anything
 * is written: a handle opened deep into a busy run has been left waiting for good. Each is locked until removed, so other tabs'
 * cleanup skips it; opening the folder first removes what no tab holds, left by tabs that closed without removing their own.
 */
export async function rowFiles(folder: string): Promise<(name: string) => Promise<RowFile>> {
  const budget = { used: 0 };
  if (typeof FileSystemFileHandle === 'undefined' || !('createSyncAccessHandle' in FileSystemFileHandle.prototype) || !navigator.storage?.getDirectory || !navigator.locks)
    return async () => memoryRows(budget);
  let parent: FileSystemDirectoryHandle;
  try { parent = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true }); }
  catch (cause) { if (storageUnavailable(cause)) return async () => memoryRows(budget); throw cause; }
  const lock = (name: string) => `${folder}:${name}`;
  for await (const name of parent.keys()) await navigator.locks.request(lock(name), { ifAvailable: true },
    held => held ? parent.removeEntry(name, { recursive: true }).catch(() => {}) : undefined);
  return async name => {
    let release!: () => void;
    await new Promise<void>((acquired, reject) => {
      navigator.locks.request(lock(name), () => new Promise<void>(unlock => {
        release = unlock;
        acquired();
      })).catch(reject);
    });
    try {
      const directory = await parent.getDirectoryHandle(name, { create: true });
      const handle = await (await directory.getFileHandle('rows.bin', { create: true })).createSyncAccessHandle();
      return {
        file: { read: (into, at) => handle.read(into, { at }), write: (from, at) => handle.write(from, { at }) },
        remove: () => { handle.close(); return parent.removeEntry(name, { recursive: true }).finally(release); },
      };
    } catch (cause) {
      try { await parent.removeEntry(name, { recursive: true }).catch(() => {}); } finally { release(); }
      if (storageUnavailable(cause)) return memoryRows(budget);
      throw cause;
    }
  };
}
