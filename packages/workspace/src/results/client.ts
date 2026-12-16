import type { Statistics, ComparisonPlan, Tolerance } from './compare.js';
import type { DerivedContext } from '../domain/derived.js';
import type { RowOf, Followed, ResultBatch, ResultsCommand, ResultsMessage, ResultsReply } from './protocol.js';

export interface ResultSource {
  follow(followed: readonly Followed[], signal: AbortSignal, apply: (batch: ResultBatch) => Promise<unknown>): Promise<void>;
  valuesAt(columns: readonly (string | null)[], row: RowOf, signal: AbortSignal): Promise<Float64Array>;
  tableValues(columns: readonly (string | null)[], row: RowOf, signal: AbortSignal): Promise<Float64Array>;
}

/** One live task: starting another stops it, and a stopped task never reports. */
export class Feed {
  #current: AbortController | undefined;
  start(task: (signal: AbortSignal) => Promise<unknown>, failed: (cause: unknown) => void) {
    this.#current?.abort();
    const abort = this.#current = new AbortController();
    void task(abort.signal).catch(cause => { if (!abort.signal.aborted) failed(cause); });
  }
  stop() { this.#current?.abort(); this.#current = undefined; }
}

/** What a run says when its results cannot be read, as when the files this page was built with are gone since it opened. */
const unreadable = "This run's results could not be read. Download the case, then reload the page.";

/**
 * A run's results, read off the main thread in one worker however many recordings follow them: small commands in, latkit's
 * batches moved out, each read under `packetBytes`. Each feed asks for a batch only once the last is applied, so a slow
 * recording queues nothing.
 */
export class RunResults {
  #worker: Worker;
  #id = 0;
  #feeds = 0;
  #pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  #closed: Error | undefined;
  #opened: Promise<unknown>;

  /** Reads the run whose port `port` gives, once it does. */
  constructor(port: Promise<MessagePort>, packetBytes: number, derived: DerivedContext) {
    try { this.#worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }); }
    catch (cause) {
      void port.then(opened => opened.close(), () => {});
      throw cause;
    }
    this.#worker.onmessage = ({ data }: MessageEvent<ResultsReply>) => {
      const pending = this.#pending.get(data.id);
      this.#pending.delete(data.id);
      if (data.error) pending?.reject(Object.assign(new Error(data.error.message), data.error)); else pending?.resolve(data.value);
    };
    // A worker that faulted cannot close itself.
    const fault = (error: Error) => { this.close(error); this.#worker.terminate(); };
    this.#worker.onerror = event => { event.preventDefault(); fault(new Error(event.message || unreadable)); };
    this.#worker.onmessageerror = () => fault(new Error('Cannot decode the result worker\'s reply.'));
    this.#opened = port.then(opened => {
      if (this.#closed) { opened.close(); throw this.#closed; }
      return this.#request({ kind: 'open', port: opened, packetBytes, derived }, undefined, [opened]);
    });
    // A feed hears why it could not open.
    this.#opened.catch(error => this.close(error));
  }
  #request<T>(command: ResultsCommand, signal?: AbortSignal, transfer: Transferable[] = []): Promise<T> {
    if (this.#closed) return Promise.reject(this.#closed);
    if (signal?.aborted) return Promise.reject(signal.reason);
    const id = this.#id++;
    return new Promise((resolve, reject) => {
      const cleanup = () => { this.#pending.delete(id); signal?.removeEventListener('abort', abort); };
      const abort = () => { cleanup(); reject(signal!.reason); };
      this.#pending.set(id, {
        resolve: value => { cleanup(); resolve(value as T); },
        reject: error => { cleanup(); reject(error); },
      });
      signal?.addEventListener('abort', abort, { once: true });
      try { this.#worker.postMessage({ ...command, id } satisfies ResultsMessage, { transfer }); }
      catch (error) { cleanup(); reject(error); }
    });
  }
  /** Each source has its own time axis and cached State layout in this worker. */
  source(source: string): ResultSource {
    let previous: readonly (string | null)[] | undefined;
    return {
      follow: async (followed, signal, apply) => {
        await this.#opened;
        await this.#stream<ResultBatch>({ kind: 'follow', source, followed }, signal, apply);
      },
      valuesAt: async (columns, row, signal) => {
        await this.#opened;
        return this.#request({ kind: 'values', source, columns, row }, signal);
      },
      tableValues: async (columns, row, signal) => {
        await this.#opened;
        signal.throwIfAborted();
        const changed = previous !== columns;
        previous = columns;
        return this.#request({ kind: 'tableValues', source, ...(changed && { columns }), row }, signal);
      },
    };
  }
  readonly recorded = this.source('');
  violations(source: string, tolerance: Tolerance, signal: AbortSignal) {
    return this.#request<number>({ kind: 'violations', source, tolerance }, signal);
  }
  release(source: string) { return this.#request({ kind: 'release', source }).catch(() => {}); }
  async compare(reference: RunResults, plan: ComparisonPlan, tolerance: Tolerance, source: string | null,
    signal: AbortSignal, apply: (stats: Statistics) => Promise<void>) {
    await Promise.all([this.#opened, reference.#opened]);
    signal.throwIfAborted();
    const { port1, port2 } = new MessageChannel();
    try {
      await reference.#request({ kind: 'share', port: port1 }, signal, [port1]);
      await this.#stream<Statistics>({ kind: 'compare', plan, tolerance, source, port: port2 }, signal, apply);
    } finally { port2.close(); }
  }
  async #stream<T extends ResultBatch | Statistics>(request: Omit<Extract<ResultsCommand, { kind: 'follow' }>, 'feed'> |
    Omit<Extract<ResultsCommand, { kind: 'compare' }>, 'feed'>, signal: AbortSignal, apply: (batch: T) => Promise<unknown>) {
    signal.throwIfAborted();
    const feed = this.#feeds++;
    try {
      await this.#request({ ...request, feed }, signal, request.kind === 'compare' ? [request.port] : []);
      while (true) {
        const batch = await this.#request<T | null>({ kind: 'next', feed }, signal);
        signal.throwIfAborted();
        if (!batch) return;
        await apply(batch);
        signal.throwIfAborted();
      }
    } finally { void this.#request({ kind: 'stop', feed }).catch(() => {}); }
  }
  /** Derives the frequency of each of `angles` once the run has ended: then each derived column of them reads as a recorded one. */
  async derive(angles: readonly string[]): Promise<void> {
    await this.#opened;
    await this.#request({ kind: 'derive', angles });
  }
  /** Ends every feed; the worker lets the run's port go, then ends itself. */
  close(error: Error = new DOMException('The result worker closed.', 'AbortError')) {
    if (this.#closed) return;
    this.#closed = error;
    this.#worker.postMessage({ kind: 'close' } satisfies ResultsMessage);
    for (const pending of this.#pending.values()) pending.reject(error);
    this.#pending.clear();
  }
}
