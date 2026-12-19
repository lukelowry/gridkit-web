import type { RunStatus } from '../transport/protocol.js';
import { timeRange, type RowFile } from '../storage/rows.js';
import { Recording, Recordings } from '../storage/recording.js';
import type { Failure, RunState } from '../solver.js';
import type { EngineEvent, EngineRun, Launch } from './engine.js';
/** What the solver needs of where it runs: somewhere to keep each run's recording, GridKit for each run, and the page to tell. */
export interface HostDeps {
  /** Where a run's recording is kept: its file, open before GridKit records, until the run is retired. */
  recording(run: string): Promise<RowFile>;
  launch: Launch;
  /** Each new status of a run. */
  status(run: string, status: RunStatus): void;
}

/** Why GridKit stopped, as the first error in its log says it: the line without the tags and source location before its text. */
function failureReason(log: readonly string[]) {
  return log.find(line => line.startsWith('[ERROR]'))?.replace(/^(\[[^\]]*\])+\s*(DynamicSimulation failed: (\[[^\]]*\] )?)?/, '');
}

class HostRun extends Recording {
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
        try { this.begin(event.columns); } catch (cause) { this.#fail(cause); break; }
        this.#publish();
        break;
      case 'rows':
        try { this.store!.append(event.rows); } catch (cause) { this.#fail(cause); break; }
        // Output already batches rows. Each delivery must wake waiting readers.
        this.#publish();
        break;
      case 'log':
        // GridKit colours its tags wherever it writes.
        this.#log.push(event.text.replace(/\x1b\[[0-9;]*m/g, ''));
        break;
      case 'exit':
        this.#end(event.status === 0 ? this.#recorded()
          : { code: 'simulation', message: failureReason(this.#log) || `DynamicSimulation exited with code ${event.status}.` });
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
    if (this.ended) {
      this.log = Promise.resolve(new Blob(this.#log.map(line => `${line}\n`), { type: 'text/plain' }));
      this.#log = [];
    }
    this.deps.status(this.address, this.status());
  }

  status(): RunStatus {
    const view = this.extent;
    return { state: this.state, rows: view?.rows ?? 0, range: view ? timeRange(view) : null,
      ...this.failure && { error: this.failure } };
  }

  override retire() {
    this.#launched?.stop();
    return super.retire();
  }
}

export class Host {
  readonly recordings = new Recordings(async id => new HostRun(id, await this.deps.recording(id), this.deps));

  constructor(private deps: HostDeps) {}

  start(address: string, signal: AbortSignal, prepare: () => Promise<EngineRun>) {
    return this.recordings.start(address, async recording => {
      signal.throwIfAborted();
      const input = await prepare();
      signal.throwIfAborted();
      recording.start(input);
    });
  }

  async cancel(address: string) { this.recordings.get(address).cancel(); }
  close() { this.recordings.close(); }
}
