import { isTerminal, SolverError, type Failure, type RowsQuery, type RunState } from '../index.js';
import { checkRows, type Reply, type RowsHeader, type RunStatus } from '../protocol.js';
import type { EngineEvent, EngineRun, Launch } from './engine.js';
import { expired, Store, timeRange, type Blocks } from './store.js';

/** Where a run's recording is kept: its file, open before GridKit records, until the run is retired. */
export interface RecordingFiles {
  readonly file: Blocks;
  /** Closes the file and removes it. */
  remove(): Promise<void>;
}
/** What the solver needs of where it runs: somewhere to keep each run's recording, GridKit for each run, and the page to tell. */
export interface HostDeps {
  recording(run: string): Promise<RecordingFiles>;
  launch: Launch;
  /** Each new status of a run; the last carries its log. */
  status(run: string, status: RunStatus, log?: string): void;
}

/** How long a read holds for more rows; the reader asks again if nothing came. */
const holdMs = 20_000;
/** How often row commits are announced, as the solver service announces them. */
const announceMs = 50;

/** One simulation: GridKit running it, what it has recorded, and who is waiting to hear. */
class HostRun {
  state: RunState = 'running';
  sequence = 1;
  failure: Failure | undefined;
  store: Store | undefined;
  retired = false;
  #log: string[] = [];
  #waiting = new Set<() => void>();
  #announced = 0;
  #launched: { stop(): void } | undefined;

  constructor(readonly address: string, private files: RecordingFiles, private deps: HostDeps) {}

  get ended() { return isTerminal(this.state); }

  /** The page first hears of the run with its columns, or why it failed: until GridKit records, the run is preparing. */
  start(run: EngineRun) {
    this.#launched = this.deps.launch(run, event => this.#handle(event));
  }

  #handle(event: EngineEvent) {
    if (this.ended || this.retired) return;
    switch (event.kind) {
      case 'columns':
        this.store = new Store(event.columns, this.files.file);
        this.#publish();
        break;
      case 'rows':
        try { this.store!.append(event.rows); } catch (cause) { this.#fail(cause); break; }
        if (performance.now() - this.#announced >= announceMs) this.#publish();
        break;
      case 'log':
        this.#log.push(event.text);
        break;
      case 'exit':
        this.#end(event.status === 0 ? this.#recorded()
          : { code: 'simulation', message: `DynamicSimulation exited with code ${event.status}. Download the log for details.` });
        break;
      case 'error':
        this.#end({ code: event.code, message: event.message || 'DynamicSimulation stopped. Download the log for details.' });
        break;
    }
  }

  /** A completed run has recorded something. */
  #recorded(): Failure | undefined {
    return this.store?.extent.rows ? undefined : { code: 'output', message: 'DynamicSimulation recorded no samples.' };
  }
  #fail(cause: unknown) {
    this.#launched?.stop();
    const { message } = cause as { message?: string };
    this.#end({ code: 'output', message: message ?? String(cause) });
  }
  #end(failure: Failure | undefined, state: RunState = failure ? 'failed' : 'completed') {
    if (this.ended) return;
    this.failure = failure;
    this.#publish(state);
  }

  /** Stops GridKit and confirms it: what it recorded is already committed. */
  cancel() {
    if (this.ended) return;
    this.#launched?.stop();
    this.#end(undefined, 'cancelled');
  }

  /** Says what changed: readers hear at once, and the page with each status. */
  #publish(state?: RunState) {
    if (state) this.state = state;
    this.sequence++;
    for (const wake of [...this.#waiting]) wake();
    this.#announce();
  }
  #announce() {
    this.#announced = performance.now();
    this.deps.status(this.address, this.status(), this.ended ? this.#log.map(line => `${line}\n`).join('') : undefined);
  }

  status(): RunStatus {
    const view = this.store?.extent;
    return { sequence: this.sequence, state: this.state, rows: view?.rows ?? 0, range: view ? timeRange(view) : null,
      ...this.failure && { error: this.failure } };
  }

  /** The run's store, once it records; a retired run answers that it has expired. */
  recording(): Store {
    if (this.retired) throw expired();
    if (!this.store) throw new SolverError('unavailable', 'Nothing is recorded yet.');
    return this.store;
  }
  /** The run's state, unless it has been retired. */
  current(): RunState {
    if (this.retired) throw expired();
    return this.state;
  }

  /**
   * Resolves once more than `rows` are committed, the run ends or is retired, or a read has held long enough; rejects as soon as
   * its reader leaves.
   */
  hold(rows: number, signal: AbortSignal) {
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

  /** Stops the run and removes what it recorded. */
  async retire() {
    this.retired = true;
    this.#launched?.stop();
    for (const wake of [...this.#waiting]) wake();
    this.store?.retire();
    await this.files.remove();
  }
}

function reportCleanupFailure(cause: unknown) {
  console.error('Could not remove a solver recording.', cause);
}

/** The solver service in this page: one run at a time, its rows read back as the service reads them. */
export class Host {
  #current: HostRun | undefined;
  #starting = false;

  constructor(private deps: HostDeps) {}

  /** Starts a run; only a good request retires the run before it. */
  async start(address: string, signal: AbortSignal, prepare: () => Promise<EngineRun>) {
    const previous = this.#current;
    if (this.#starting || (previous && !previous.ended)) throw new SolverError('busy', 'A simulation is already active.');
    this.#starting = true;
    let next: HostRun | undefined;
    try {
      signal.throwIfAborted();
      const input = await prepare();
      signal.throwIfAborted();
      next = new HostRun(address, await this.deps.recording(address), this.deps);
      signal.throwIfAborted();
      next.start(input);
      this.#current = next;
    } catch (cause) {
      if (next) await next.retire().catch(reportCleanupFailure);
      throw cause;
    } finally {
      this.#starting = false;
    }
    if (previous) void previous.retire().catch(reportCleanupFailure);
  }

  async cancel(address: string) { this.#run(address).cancel(); }

  #run(address: string) {
    const run = this.#current;
    if (!run || run.address !== address || run.retired) throw expired();
    return run;
  }

  /** Rows, as the solver service's rows answer them: one part, read for this reply alone. */
  async rows(address: string, query: RowsQuery, signal: AbortSignal): Promise<Reply<RowsHeader>> {
    const { from, at, capacity } = checkRows(query), run = this.#run(address), store = run.recording(), columns = store.selection(query.columns);
    if (query.wait) await run.hold(from, signal);
    const state = run.current(), view = store.extent, first = at === undefined ? from : store.rowAt(view, at);
    const count = Math.max(0, Math.min(capacity, view.rows - first));
    return { header: { rows: view.rows, state, range: timeRange(view), first, count }, parts: [store.read(first, count, columns).buffer] };
  }

  /** The recording as CSV, as the solver service's results download has it: each chunk made only when it is asked for. */
  async *csv(address: string): AsyncGenerator<ArrayBuffer> {
    const store = this.#run(address).recording();
    for (const chunk of store.csv(store.extent)) yield chunk.buffer;
  }
}
