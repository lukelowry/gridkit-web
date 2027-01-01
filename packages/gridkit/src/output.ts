import { columnCount, type EngineEvent, type RecordedFields, type Source } from 'solver';

/** Flush even a small batch once this interval has elapsed. */
const batchMs = 50;
const maxHeaderBytes = 16 << 20;

/**
 * One of GridKit's binary outputs, read however it is written: a line of JSON listing the fields
 * recorded, then whole rows of doubles, time first. Drain full batches or flush on the timer. Only a partial row carries over to the next buffer.
 */
export class Output {
  #pending = new Uint8Array(64 << 10);
  #length = 0;
  /** A row's bytes, once the header is read. */
  #row = 0;
  #failed = false;
  #posted = performance.now();

  constructor(readonly source: Source, private readonly post: (event: EngineEvent, transfer?: Transferable[]) => void) {}

  write(bytes: Uint8Array) {
    if (this.#failed) return;
    if (!this.#row) {
      const end = bytes.indexOf(10);
      const size = this.#length + (end < 0 ? bytes.length : end);
      if (size > maxHeaderBytes) { this.#fail('The recording header is too large.'); return; }
      if (size > this.#pending.length) {
        const grown = new Uint8Array(Math.max(2 * this.#pending.length, size));
        grown.set(this.#pending.subarray(0, this.#length));
        this.#pending = grown;
      }
      this.#pending.set(end < 0 ? bytes : bytes.subarray(0, end), this.#length);
      this.#length = size;
      if (end < 0) return;
      let fields: RecordedFields;
      // Size a row without a schema: its library would load again for each run.
      try {
        fields = JSON.parse(new TextDecoder().decode(this.#pending.subarray(0, size))) as RecordedFields;
        this.#row = 8 * (1 + columnCount(fields));
        if (!(this.#row > 8)) throw new Error('No columns.');
      } catch { this.#fail('The recording header is invalid.'); return; }
      this.post({ kind: 'fields', source: this.source, fields });
      this.#length = 0;
      this.#pending = new Uint8Array(this.#capacity(1 << 20));
      bytes = bytes.subarray(end + 1);
    }
    for (let offset = 0; offset < bytes.length;) {
      const count = Math.min(bytes.length - offset, this.#pending.length - this.#length);
      this.#pending.set(bytes.subarray(offset, offset + count), this.#length);
      this.#length += count;
      offset += count;
      if (this.#length === this.#pending.length) this.#flush();
    }
    if (this.#length >= this.#row && performance.now() - this.#posted >= batchMs) this.#flush();
  }

  #capacity(bytes: number) {
    return Math.max(1, Math.floor(bytes / this.#row)) * this.#row;
  }

  /** Full batches transfer directly. A timed flush carries only the incomplete row forward. */
  #flush(final = false) {
    const whole = this.#row && this.#length - this.#length % this.#row;
    if (!whole) return;
    this.#posted = performance.now();
    const buffer = this.#pending.buffer;
    this.#length -= whole;
    if (!final) {
      const target = Math.min(1 << 20, Math.max(64 << 10, 2 * whole));
      this.#pending = new Uint8Array(this.#capacity(target));
      if (this.#length) this.#pending.set(new Uint8Array(buffer, whole, this.#length));
    }
    this.post({ kind: 'rows', source: this.source, rows: new Float64Array(buffer, 0, whole / 8) }, [buffer]);
  }

  /** Sends the rows still held. A recording cut short fails the run, unless its engine `failed` and so cut it. */
  end(failed = false) {
    if (this.#failed) return;
    this.#flush(true);
    if (this.#length && !failed) this.#fail(this.#row ? 'The recording ends in an incomplete row.' : 'The recording ends in its header.');
  }

  /** Fails the run: nothing more of its output is read. */
  #fail(message: string) {
    this.#failed = true;
    this.post({ kind: 'end', error: { code: 'output', message } });
  }
}
