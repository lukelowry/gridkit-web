import { runStates, SolverError } from '../solver.js';
import type { RowsQuery } from '../results.js';
import { checkRows, type Reply, type RunStatus, type SampleWindow } from '../transport/protocol.js';
import { z } from 'zod';

// The service's replies: a length-prefixed JSON header, then its rows' times and values. Each is refused before it is held if it
// is more than was asked for.

const index = z.int().nonnegative();
const revision = z.strictObject({
  rows: index, state: z.enum(runStates), range: z.tuple([z.number(), z.number()]).nullable(),
});
const windowSchema = revision.extend({ first: index, count: index });
const statusSchema = revision.extend({
  sequence: index, error: z.object({ code: z.string(), message: z.string() }).optional(),
});
function valid({ rows, state, range }: z.infer<typeof revision>) {
  return (rows === 0) === (range === null) && (!range || range[0] <= range[1]) && (state !== 'completed' || rows > 0);
}

export function statusOf(value: unknown): RunStatus {
  const result = statusSchema.safeParse(value);
  if (!result.success || !valid(result.data) || result.data.state === 'failed' && !result.data.error)
    throw new SolverError('protocol', 'Invalid solver status.');
  const { error, ...status } = result.data;
  return error ? { ...status, error } : status;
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
    if (!size || size > 1024) throw invalid();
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

/** Rows: their header, then one part, their times and values. */
export async function rowsReply(response: Response, query: RowsQuery): Promise<Reply<SampleWindow>> {
  const body = new Body(response.body);
  try {
    const { capacity, at, from } = checkRows(query);
    const parsed = windowSchema.safeParse(await body.header());
    if (!parsed.success) throw invalid();
    const header = parsed.data, { rows, first, count } = header;
    if (!valid(header) ||
        (at === undefined ? first !== from : first >= Math.max(1, rows)) || count > capacity || (count && count > rows - first)) throw invalid();
    const part = await body.take(8 * count * (1 + query.columns.length));
    await body.end();
    return { header, parts: [part] };
  } finally { await body.close(); }
}
