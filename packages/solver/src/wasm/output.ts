import type { EngineEvent } from './engine.js';

/** Flush even a small batch once this interval has elapsed. */
const batchMs = 50;

/**
 * GridKit's binary output, read as the solver service reads its recording, however it is written: a header line of columns, t
 * first, then whole rows of doubles. Drain full batches or flush on the timer. Only a partial row carries over to the next buffer.
 */
export class Output {
  #pending = new Uint8Array(64 << 10);
  #length = 0;
  /** A row's bytes, once the header is read. */
  #row = 0;
  #failed = false;
  #posted = performance.now();

  constructor(private post: (event: EngineEvent, transfer?: Transferable[]) => void) {}

  write(bytes: Uint8Array) {
    if (this.#failed) return;
    const from = this.#length;
    if (from + bytes.length > this.#pending.length) {
      const grown = new Uint8Array(Math.max(2 * this.#pending.length, from + bytes.length));
      grown.set(this.#pending.subarray(0, from));
      this.#pending = grown;
    }
    this.#pending.set(bytes, from);
    this.#length += bytes.length;
    if (!this.#row) {
      const end = this.#pending.subarray(from, this.#length).indexOf(10);
      if (end < 0) return;
      const header = from + end, columns = new TextDecoder().decode(this.#pending.subarray(0, header)).trim().split(',');
      if (columns.length < 2 || columns[0] !== 't') { this.#fail('The recording has no time column.'); return; }
      this.#row = 8 * columns.length;
      this.post({ kind: 'columns', columns: columns.slice(1) });
      this.#pending.copyWithin(0, header + 1, this.#length);
      this.#length -= header + 1;
    }
    if (this.#length >= Math.max(this.#row, 1 << 20) || performance.now() - this.#posted >= batchMs) this.#flush();
  }

  /** Sends every whole row held, in a buffer of their own; a partial row stays to start the next. */
  #flush() {
    this.#posted = performance.now();
    const whole = this.#row && this.#length - this.#length % this.#row;
    if (!whole) return;
    const buffer = this.#pending.buffer;
    const tail = this.#pending.subarray(whole, this.#length);
    this.#pending = new Uint8Array(Math.max(64 << 10, this.#row, tail.length));
    this.#pending.set(tail);
    this.#length = tail.length;
    this.post({ kind: 'rows', rows: new Float64Array(buffer, 0, whole / 8) }, [buffer]);
  }

  /**
   * Sends the rows still held, then how GridKit's main `ended`. A recording cut short, in its header or within a row, is GridKit's
   * failure when GridKit failed, and the recording's otherwise.
   */
  end(ended: Extract<EngineEvent, { kind: 'exit' | 'error' }>) {
    if (this.#failed) return;
    this.#flush();
    const succeeded = ended.kind === 'exit' && ended.status === 0;
    if (this.#length && succeeded) this.#fail(this.#row ? 'The recording ends in an incomplete row.' : 'The recording ends in its header.');
    else this.post(ended);
  }

  /** Fails the run: the solver stops GridKit, and nothing more of its output is read. */
  #fail(message: string) {
    this.#failed = true;
    this.post({ kind: 'error', code: 'output', message });
  }
}
