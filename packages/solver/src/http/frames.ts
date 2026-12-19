import { isTerminal, runStates, SolverError } from '../solver.js';
import type { Recording } from '../storage/recording.js';
import { z } from 'zod';
import { recording } from '../../protocol/http.js';

const { pageBytes, maxHeaderBytes, maxRowBytes } = recording;

const index = z.int().nonnegative();
const page = z.strictObject({
  first: index, count: index, rows: index,
  columns: z.array(z.string().min(1)).nonempty().optional(),
  state: z.enum(runStates), range: z.tuple([z.number(), z.number()]).nullable(),
  solveSeconds: z.number().nonnegative().optional(),
  error: z.object({ code: z.string(), message: z.string() }).optional(),
});
const invalid = () => new SolverError('protocol', 'Invalid solver recording.');
export class Interrupted extends Error {}

/** HTTP fragments may split the length, UTF-8, or even a single number. */
class Body {
  #reader: ReadableStreamDefaultReader<Uint8Array>;
  #chunk: Uint8Array = new Uint8Array();
  #offset = 0;

  constructor(stream: Response['body']) {
    if (!stream) throw invalid();
    this.#reader = stream.pipeThrough(new DecompressionStream('gzip')).getReader();
  }

  async #next() {
    try { return await this.#reader.read(); }
    catch (cause) { throw new Interrupted('Recording interrupted.', { cause }); }
  }

  async fill(bytes: Uint8Array) {
    for (let filled = 0; filled < bytes.length;) {
      if (this.#offset === this.#chunk.length) {
        const next = await this.#next();
        if (next.done) throw new Interrupted('Incomplete recording.');
        this.#chunk = next.value;
        this.#offset = 0;
      }
      const count = Math.min(bytes.length - filled, this.#chunk.length - this.#offset);
      bytes.set(this.#chunk.subarray(this.#offset, this.#offset + count), filled);
      this.#offset += count;
      filled += count;
    }
  }

  async header() {
    const prefix = new Uint8Array(4);
    await this.fill(prefix);
    const size = new DataView(prefix.buffer).getUint32(0, true);
    if (!size || size > maxHeaderBytes) throw invalid();
    const bytes = new Uint8Array(size);
    await this.fill(bytes);
    let input: unknown;
    try { input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
    catch { throw invalid(); }
    const result = page.safeParse(input);
    if (!result.success) throw invalid();
    return result.data;
  }

  async end() {
    if (this.#offset !== this.#chunk.length) throw invalid();
    for (;;) {
      const next = await this.#next();
      if (next.done) return;
      if (next.value.byteLength) throw invalid();
    }
  }

  async close() {
    await this.#reader.cancel().catch(() => {});
    this.#reader.releaseLock();
  }
}

/** One decoder and one whole-row scratch buffer for a run, including retries. */
export class Pages {
  #buffer: Float64Array | undefined;
  #available = 0;

  constructor(private recording: Recording) {}

  async receive(response: Response, progress: (finished: boolean) => void) {
    const body = new Body(response.body);
    try {
      const { first, count, columns, rows, state, range, solveSeconds, error } = await body.header();
      const recording = this.recording;
      if (first !== (recording.extent?.rows ?? 0) || rows < this.#available ||
          count > rows - first || (!count && first !== rows) ||
          (rows === 0) !== (range === null) || (range && range[0] > range[1]) ||
          (state === 'completed' && !rows) || (state === 'failed') !== !!error ||
          (first === 0 && count > 0) !== !!columns) throw invalid();
      this.#available = rows;
      if (columns) {
        if (8 * (1 + columns.length) > maxRowBytes || new Set(columns).size !== columns.length) throw invalid();
        // A dropped first page may already have installed the columns without committing a row.
        const known = recording.store?.columns;
        if (!known) recording.begin(columns);
        else if (known.length !== columns.length || known.some((name, i) => name !== columns[i])) throw invalid();
      }
      if (!count) await body.end();
      else {
        const store = recording.store!, width = store.columns.length + 1, stride = 8 * width;
        if (count > Math.max(1, Math.floor(pageBytes / stride))) throw invalid();
        const capacity = Math.max(1, Math.floor((1 << 20) / stride));
        const buffer = this.#buffer ??= new Float64Array(capacity * width);
        for (let left = count; left > 0;) {
          const n = Math.min(capacity, left);
          await body.fill(new Uint8Array(buffer.buffer, 0, n * stride));
          left -= n;
          if (!left) await body.end();
          store.append(buffer.subarray(0, n * width));
          if (left) progress(isTerminal(state));
        }
      }
      if (range && (recording.extent?.start !== range[0] ||
          (first + count === rows ? recording.extent.end !== range[1] : recording.extent.end > range[1])))
        throw new SolverError('protocol', 'The recording does not match the reported time range.');
      return { rows, state, range, ...error && { error }, ...solveSeconds !== undefined && { solveSeconds } };
    } finally { await body.close(); }
  }
}
