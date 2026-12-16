import { runStates, SolverError } from '../solver.js';
import type { RunStatus } from '../transport/protocol.js';
import type { Recording } from '../storage/recording.js';
import { z } from 'zod';

const index = z.int().nonnegative();
const statusSchema = z.strictObject({
  rows: index, state: z.enum(runStates), range: z.tuple([z.number(), z.number()]).nullable(),
  sequence: index, solveSeconds: z.number().nonnegative().optional(), error: z.object({ code: z.string(), message: z.string() }).optional(),
});
function valid({ rows, state, range }: z.infer<typeof statusSchema>) {
  return (rows === 0) === (range === null) && (!range || range[0] <= range[1]) && (state !== 'completed' || rows > 0);
}

export function statusOf(value: unknown): RunStatus {
  const result = statusSchema.safeParse(value);
  if (!result.success || !valid(result.data) || result.data.state === 'failed' && !result.data.error)
    throw new SolverError('protocol', 'Invalid solver status.');
  const { error, solveSeconds, ...status } = result.data;
  return { ...status, ...error && { error }, ...solveSeconds !== undefined && { solveSeconds } };
}

const invalid = () => new SolverError('protocol', 'Invalid solver reply.');

/** A reply's bytes, however the transport fragments them. */
class Body {
  #reader: ReadableStreamDefaultReader<Uint8Array>;
  #chunk: Uint8Array = new Uint8Array();
  #offset = 0;
  #closed = false;
  constructor(stream: ReadableStream<Uint8Array> | null) {
    if (!stream) throw invalid();
    this.#reader = stream.getReader();
  }
  /** The next `size` bytes, gathered into a buffer of their own that the numbers are read from in place. */
  async take(size: number): Promise<ArrayBuffer> {
    const bytes = new Uint8Array(size);
    for (let filled = 0; filled < size;) {
      if (this.#offset === this.#chunk.length) {
        const next = await this.#reader.read();
        if (next.done) throw invalid();
        this.#chunk = next.value; this.#offset = 0;
      }
      const count = Math.min(size - filled, this.#chunk.length - this.#offset);
      bytes.set(this.#chunk.subarray(this.#offset, this.#offset + count), filled);
      this.#offset += count; filled += count;
    }
    return bytes.buffer;
  }
  async header(): Promise<unknown> {
    const size = new DataView(await this.take(4)).getUint32(0, true);
    if (!size || size > 16 << 20) throw invalid();
    try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await this.take(size))); }
    catch (cause) { throw (cause as { name?: string }).name === 'AbortError' ? cause : invalid(); }
  }
  async end() {
    if (this.#offset !== this.#chunk.length) throw invalid();
    for (;;) {
      const next = await this.#reader.read();
      if (next.done) return;
      if (next.value.byteLength) throw invalid();
    }
  }
  async close() {
    if (this.#closed) return;
    this.#closed = true;
    await this.#reader.cancel().catch(() => {});
    this.#reader.releaseLock();
  }
}

/** Read each row once in file order. Only the first range carries column names. */
export async function receive(response: Response, recording: Recording, count: number, progress: () => void) {
  const body = new Body(response.body);
  try {
    if (!recording.extent?.rows) {
      const names = z.array(z.string().min(1)).nonempty().safeParse(await body.header());
      if (!names.success || new Set(names.data).size !== names.data.length) throw invalid();
      recording.begin(names.data);
    }
    const store = recording.store!, stride = 8 * (1 + store.columns.length);
    const batch = Math.max(1, Math.floor((1 << 20) / stride));
    while (count > 0) {
      const n = Math.min(batch, count);
      const rows = new Float64Array(await body.take(n * stride));
      count -= n;
      if (!count) await body.end();
      store.append(rows);
      if (count) progress();
    }
  } finally { await body.close(); }
}
