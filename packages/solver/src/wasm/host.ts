import type { RunStatus } from '../transport/protocol.js';
import { expired, timeRange, type RowFile } from '../storage/rows.js';
import { Recording, reportCleanupFailure } from '../storage/recording.js';
import { SolverError, type ArtifactName, type Failure, type RunState } from '../solver.js';
import type { RowsQuery } from '../results.js';
import type { EngineEvent, EngineRun, Launch } from './engine.js';
/** What the solver needs of where it runs: somewhere to keep each run's recording, GridKit for each run, and the page to tell. */
export interface HostDeps {
  /** Where a run's recording is kept: its file, open before GridKit records, until the run is retired. */
  recording(run: string): Promise<RowFile>;
  launch: Launch;
  /** Each new status of a run. */
  status(run: string, status: RunStatus): void;
}

class HostRun extends Recording {
  sequence = 1;
  failure: Failure | undefined;
  #log: string[] = [];
  #launched: { stop(): void } | undefined;

  constructor(readonly address: string, files: RowFile, private deps: HostDeps) { super(files); }

  /** The page first hears of the run with its columns, or why it failed: until GridKit records, the run is preparing. */
  start(run: EngineRun) {
    this.#launched = this.deps.launch(run, event => this.#handle(event));
  }

  #handle(event: EngineEvent) {
    if (this.ended || this.retired) return;
    switch (event.kind) {
      case 'columns':
        this.begin(event.columns);
        this.#publish();
        break;
      case 'rows':
        try { this.store!.append(event.rows); } catch (cause) { this.#fail(cause); break; }
        // Output already batches rows. Each delivery must wake waiting readers.
        this.#publish();
        break;
      case 'log':
        this.#log.push(event.text);
        break;
      case 'exit':
        this.#end(event.status === 0 ? this.#recorded()
          : { code: 'simulation', message: `DynamicSimulation exited with code ${event.status}.` });
        break;
      case 'error':
        this.#end({ code: event.code, message: event.message || 'DynamicSimulation stopped.' });
        break;
    }
  }

  /** A completed run has recorded something. */
  #recorded(): Failure | undefined {
    return this.extent?.rows ? undefined : { code: 'output', message: 'DynamicSimulation recorded no samples.' };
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
    this.publish(state);
    this.sequence++;
    if (this.ended) {
      this.log = Promise.resolve(new Blob(this.#log.map(line => `${line}\n`), { type: 'text/plain' }));
      this.#log = [];
    }
    this.deps.status(this.address, this.status());
  }

  status(): RunStatus {
    const view = this.extent;
    return { sequence: this.sequence, state: this.state, rows: view?.rows ?? 0, range: view ? timeRange(view) : null,
      ...this.failure && { error: this.failure } };
  }

  override retire() {
    this.#launched?.stop();
    return super.retire();
  }
}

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

  rows(address: string, query: RowsQuery, signal: AbortSignal) { return this.#run(address).rows(query, signal); }
  artifact(address: string, name: ArtifactName) { return this.#run(address).artifact(name); }
  close() {
    if (this.#current) void this.#current.retire().catch(reportCleanupFailure);
    this.#current = undefined;
  }
}
