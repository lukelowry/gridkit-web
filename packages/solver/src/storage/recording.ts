import { recording } from '../../protocol/http.js';
import { checkRows, type ArtifactHeader, type Reply, type SampleWindow } from '../transport/protocol.js';
import { expired, RowStore, timeRange, type RowFile } from './rows.js';
import { isTerminal, SolverError, type ArtifactName, type RunId, type RunState } from '../solver.js';
import type { RowsQuery } from '../results.js';

const holdMs = 20_000;

/** Readers of either solver see only the rows already committed in this worker. */
export class LiveRows {
  state: RunState = 'running';
  store: RowStore | undefined;
  retired = false;
  #waiting = new Set<() => void>();

  constructor(private files: RowFile) {}

  get ended() { return isTerminal(this.state); }
  get extent() { return this.store?.extent; }

  begin(columns: readonly string[]) {
    if (this.retired) throw expired();
    this.store = new RowStore(columns, this.files.file);
  }

  publish(state: RunState = this.state) {
    this.state = state;
    for (const wake of [...this.#waiting]) wake();
  }

  /** The run's store, once it records; a retired run answers that it has expired. */
  protected recording(): RowStore {
    if (this.retired) throw expired();
    if (!this.store) throw new SolverError('unavailable', 'Nothing is recorded yet.');
    return this.store;
  }
  /**
   * Resolves once more than `rows` are committed, the run ends or is retired, or a read has held long enough; rejects as soon as
   * its reader leaves.
   */
  #hold(rows: number, signal: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
      const done = () => this.retired || this.ended || (this.store?.extent.rows ?? 0) > rows;
      if (signal.aborted) { reject(signal.reason); return; }
      if (done()) { resolve(); return; }
      const settle = (then: () => void) => {
        clearTimeout(timer); this.#waiting.delete(wake); signal.removeEventListener('abort', leave);
        then();
      };
      const wake = () => { if (done()) settle(resolve); };
      const leave = () => settle(() => reject(signal.reason));
      const timer = setTimeout(() => settle(resolve), holdMs);
      this.#waiting.add(wake);
      signal.addEventListener('abort', leave, { once: true });
    });
  }

  protected async window(query: RowsQuery, signal?: AbortSignal, columns?: readonly number[]) {
    const { from, at, capacity } = checkRows(query), store = this.recording();
    if (query.wait && columns && !this.ended && !signal?.aborted) store.follow(columns);
    if (query.wait) await this.#hold(from, signal ?? new AbortController().signal);
    if (this.retired) throw expired();
    const view = store.extent, first = at === undefined ? from : store.rowAt(view, at);
    const count = Math.max(0, Math.min(capacity, view.rows - first));
    return { rows: view.rows, state: this.state, range: timeRange(view), first, count };
  }

  async retire() {
    if (this.retired) return;
    this.retired = true;
    for (const wake of [...this.#waiting]) wake();
    this.store?.retire();
    await this.files.remove();
  }
}

export class Recording extends LiveRows {
  log: Promise<Blob | null> | undefined;
  #link: string | undefined;
  #owners = 1;

  override begin(columns: readonly string[]) {
    if (this.store || !columns.length || 8 * (1 + columns.length) > recording.maxRowBytes)
      throw new SolverError('protocol', 'Invalid recording width.');
    super.begin(columns);
  }

  retain() { this.#owners++; }
  release() {
    if (--this.#owners === 0) return this.retire();
  }

  async rows(query: RowsQuery, signal: AbortSignal): Promise<Reply<SampleWindow>> {
    const store = this.recording(), columns = store.selection(query.columns);
    const header = await this.window(query, signal, columns);
    header.count = Math.min(header.count, store.readCapacity(columns));
    return { header, parts: [store.read(header.first, header.count, columns).buffer] };
  }

  async artifact(name: ArtifactName): Promise<Reply<ArtifactHeader>> {
    if (name === 'results') return this.extent?.rows ? { header: {}, parts: this.#csv() } : { header: null, parts: [] };
    const log = await this.log;
    if (!log || this.retired) return { header: null, parts: [] };
    this.#link ??= URL.createObjectURL(log);
    return { header: { href: this.#link }, parts: [] };
  }

  async *#csv(): AsyncGenerator<ArrayBuffer> {
    const store = this.recording();
    for (const chunk of store.csv(store.extent)) yield chunk.buffer;
  }

  override retire() {
    if (this.#link) URL.revokeObjectURL(this.#link);
    return super.retire();
  }
}

/** One engine slot. Finished recordings live until their owner and open readers release them. */
export class Recordings<T extends Recording = Recording> {
  #held = new Map<RunId, T>();
  #starting = false;
  #closed = false;

  constructor(private create: (id: RunId) => Promise<T>) {}

  async start(id: RunId, launch: (recording: T) => Promise<void>) {
    if (this.#closed) throw expired();
    if (this.#starting || this.#held.has(id) || [...this.#held.values()].some(r => !r.ended))
      throw new SolverError('busy', 'A simulation is already active.');
    this.#starting = true;
    let recording: T | undefined;
    try {
      recording = await this.create(id);
      if (this.#closed) throw expired();
      await launch(recording);
      if (this.#closed) throw expired();
      this.#held.set(id, recording);
    } catch (cause) {
      if (recording) await recording.retire().catch(reportCleanupFailure);
      throw cause;
    } finally {
      this.#starting = false;
    }
  }

  get(id: RunId) {
    const recording = this.#held.get(id);
    if (!recording) throw expired();
    return recording;
  }

  release(id: RunId) {
    const recording = this.#held.get(id);
    this.#held.delete(id);
    return recording?.release();
  }

  close() {
    this.#closed = true;
    for (const recording of this.#held.values()) void recording.retire().catch(reportCleanupFailure);
    this.#held.clear();
  }
}

export function reportCleanupFailure(cause: unknown) {
  console.error('Could not remove a solver recording.', cause);
}
