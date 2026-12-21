import type { ResultReader, RowsReply } from '../results.js';
import { SolverError } from '../solver.js';
import { Requests } from '../requests.js';
import type { FrequencyInputs } from './derived.js';
import type { ExtentQuery, RowOf, Followed, ResultBatch, ResultsCommand } from './protocol.js';

export function resultRequests(port: MessagePort) {
  const requests: Requests<ResultsCommand> = new Requests<ResultsCommand>(port,
    message => requests.close(new SolverError('internal', message)),
    ({ code, message }) => new SolverError(String(code), message));
  port.addEventListener('close', () => requests.close(new SolverError('unavailable', 'The solver closed.')), { once: true });
  return requests;
}

export function openReader(port: MessagePort): ResultReader {
  const requests = resultRequests(port);
  return {
    rows: (query, signal) => requests.ask<RowsReply>({ kind: 'rows', query }, signal),
    close: () => requests.close(new DOMException('Results closed.', 'AbortError'), { kind: 'close' }),
  };
}

export type ResultSource = Pick<RunResults, 'follow' | 'valuesAt' | 'tableValues'>;

/** Prepare one packet while LatKit writes the preceding one. */
export class RunResults {
  #requests: Requests<ResultsCommand>;
  #opened: Promise<unknown>;
  #columns?: readonly (string | null)[];

  constructor(port: MessagePort, packetBytes: number, derived: FrequencyInputs) {
    this.#requests = resultRequests(port);
    this.#opened = this.#requests.ask({ kind: 'open', packetBytes, derived });
    this.#opened.catch(error => this.close(error));
  }
  get closed() { return !!this.#requests.closed; }
  async extent(query: ExtentQuery, signal: AbortSignal) {
    await this.#opened;
    return this.#requests.ask<readonly [number, number] | null>({ kind: 'extent', query }, signal);
  }
  async valuesAt(columns: readonly (string | null)[], row: RowOf, signal: AbortSignal) {
    await this.#opened;
    return this.#requests.ask<Float64Array>({ kind: 'values', columns, row }, signal);
  }
  async tableValues(columns: readonly (string | null)[], row: RowOf, signal: AbortSignal) {
    await this.#opened;
    signal.throwIfAborted();
    const changed = this.#columns !== columns;
    this.#columns = columns;
    return this.#requests.ask<Float64Array>({ kind: 'tableValues', ...(changed && { columns }), row }, signal);
  }
  async follow(followed: readonly Followed[], signal: AbortSignal, apply: (batch: ResultBatch) => Promise<unknown>) {
    await this.#opened;
    signal.throwIfAborted();
    try {
      let pending = this.#requests.ask<ResultBatch | null>({ kind: 'follow', followed }, signal);
      while (true) {
        const batch = await pending;
        signal.throwIfAborted();
        if (!batch) return;
        // Overlap the next read with this write. If the write fails, stop cancels the outstanding read.
        pending = this.#requests.ask<ResultBatch | null>({ kind: 'next' }, signal);
        pending.catch(() => {});
        await apply(batch);
        signal.throwIfAborted();
      }
    } finally { void this.#requests.ask({ kind: 'stop' }).catch(() => {}); }
  }
  close(error: Error = new DOMException('The results closed.', 'AbortError')) {
    this.#requests.close(error, { kind: 'close' });
  }
}
