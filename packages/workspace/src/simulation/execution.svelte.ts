import { caseStem, outputIds, type Channel } from 'formats';
import { isTerminal, SolverError, type Artifact, type Run, type RunUpdate } from 'solver';
import { load } from 'latkit';
import { errorMessage } from '../errors.js';
import { renderSignal } from '../preferences/renderer.js';
import type { PlotFeed, PlotChoice } from '../plot/plot-feed.svelte.js';
import { Feed, RunResults } from '../results/client.js';
import type { RunFeed } from '../results/feed.svelte.js';
import type { MonitoredTables } from '../case/protocol.js';
import type { TableReader } from '../results/values.svelte.js';
import { handleSolverFailure, type SolverTarget } from '../solvers.svelte.js';
import { derivedChannels, outputsByTarget, quantitiesOf, type Quantity } from './channels.js';
import { recordingName } from './sampled.js';
import { prepare, type RunRequest } from '../study/prepare.js';
import type { RunSession } from './run.svelte.js';

/** One independent execution. A slow, failed or cancelled peer cannot block its recording. */
export class Execution {
  readonly data: string;
  readonly solver;
  tables: MonitoredTables | undefined;
  get range() { return this.status.progress?.range; }
  readonly covered = $derived.by(() => this.session.covers(this));
  revision = $state<string>();
  /** Engine time when available, otherwise elapsed time since submission, in milliseconds. */
  elapsed = $state<number>();
  status = $state.raw<RunUpdate>({ state: 'preparing', progress: null });
  get busy() { return !isTerminal(this.status.state); }
  get recorded() { return !!this.status.progress?.rows; }
  get error() { return this.status.state === 'failed' ? this.status.error.message : this.openingError || this.#readError; }
  artifacts = $state.raw<readonly Artifact[]>([]);
  quantities = $state.raw<readonly Quantity[]>([]);
  channels = $state.raw<readonly Channel[]>([]);
  readonly outputsByTarget = $derived(outputsByTarget(this.channels));
  readonly angles = $derived(this.quantities.find(q => q.output === outputIds.angle && q.channels[0]?.element.collection === 'buses')?.channels ?? []);
  derivation = $state<'idle' | 'deriving' | 'ready'>('idle');
  openingError = $state('');
  opening = $state(false);
  feed = $state.raw<RunFeed>();
  plot = $state.raw<PlotFeed>();
  table: TableReader | undefined;
  results: RunResults | undefined;
  #readError = $state('');
  #run: Run | undefined;
  #observer = new Feed();
  #viewer = new Feed();
  #releaseConnection: (() => void) | undefined;
  #cancellation: Promise<void> | undefined;

  constructor(private session: RunSession, target: SolverTarget, index: number, request: RunRequest) {
    this.solver = target.choice;
    this.data = recordingName(index);
    const { connection } = target;
    let client = connection.value;
    const failed = (error: unknown) => {
      if (!this.recorded) {
        this.#releaseConnection?.();
        this.#releaseConnection = undefined;
      }
      if (client) handleSolverFailure(target, client, error);
    };
    this.#observer.start(async signal => {
      if (!client) {
        await connection.connect();
        signal.throwIfAborted();
        client = connection.value;
      }
      if (!client) throw new Error(connection.error || 'Solver unavailable.');
      this.revision = client.revision;
      signal.throwIfAborted();
      const { monitors, settings, files, tables, branches } = await prepare(client, this.solver.address, { ...request, study: session.study });
      signal.throwIfAborted();
      if (connection.value !== client) throw new Error(connection.error || 'The solver changed. Run the study again.');
      const { channels } = monitors;
      if (!channels.length) throw new Error('Select at least one output to record.');
      const started = performance.now();
      const run = this.#run = client.start(settings, files);
      await run.accepted;
      signal.throwIfAborted();
      this.#releaseConnection = connection.retain(client);
      // What a run made is named for its case, as the solver file it ran is.
      const stem = caseStem(session.caseName);
      void run.artifacts.then(items => { if (!signal.aborted) this.artifacts = items.map(item => ({ ...item, file: `${stem}.${item.file}` })); }, () => {});
      this.tables = tables;
      this.#branches = branches;
      this.retryOpening();
      for await (const update of run.updates(signal)) {
        signal.throwIfAborted();
        const previous = this.status.progress;
        if (update.state === 'completed') this.elapsed = performance.now() - started;
        this.status = update;
        if (update.state === 'failed') failed(update.error);
        if (!previous?.rows && this.recorded) {
          this.channels = channels;
          this.quantities = quantitiesOf(channels);
          session.install(this);
        } else if (previous && update.progress && previous.rows < update.progress.rows &&
            previous.range[1] <= session.playhead.time && update.progress.range[1] >= session.playhead.time) session.table.moved(this.table);
        session.advance();
      }
    }, cause => {
      const error = SolverError.of(cause);
      this.status = error.code === 'cancelled' ? { state: 'cancelled', progress: this.status.progress }
        : { state: 'failed', error, progress: this.status.progress };
      failed(error);
      session.advance();
    });
  }

  #branches: Map<string, string> | undefined;
  retryOpening = () => {
    const session = this.session, run = this.#run;
    if (session.closed || !run || !this.#branches) return;
    this.#viewer.stop();
    void this.#closeRecording()?.catch(cause => console.error('Could not release recording.', cause));
    this.openingError = '';
    this.opening = true;
    this.#viewer.start(async signal => {
      // Results whose worker failed answer nothing more: the run is read anew.
      if (this.results?.closed) { this.results = undefined; this.table = undefined; }
      const results = this.results ??= new RunResults(session.resultsWorker, run.results(), session.policy.packetBytes, session.context);
      this.table ??= { results: results.recorded, range: () => this.range, failed: this.#report };
      await load({ signal: renderSignal(signal) });
      signal.throwIfAborted();
      const { feed, plot } = await session.tiles.open(this, this.data, results.recorded,
        cause => { if (!signal.aborted) this.#recordingFailed(cause); });
      if (signal.aborted) { await feed.close(); return; }
      session.initialize(this.#branches!);
      this.feed = feed;
      this.plot = plot;
      this.opening = false;
      if (this.recorded) session.install(this);
      session.advance();
    }, this.#recordingFailed);
  };
  #report = (cause: unknown) => { this.#readError = errorMessage(cause); this.session.advance(); };
  #recordingFailed = (cause: unknown) => {
    this.opening = false;
    this.openingError = errorMessage(cause);
    this.session.advance();
  };

  /** Quantity keys are shared, column names and element coverage belong to this solver. */
  show(choice: PlotChoice) {
    if (!this.plot) return;
    const resolve = (q: Quantity | null) => q && this.quantities.find(here => here.key === q.key);
    const x = resolve(choice.x), y = resolve(choice.y), color = resolve(choice.color);
    const quantity = choice.band && resolve(choice.band.quantity);
    if (x === undefined || y === undefined || color === undefined || (choice.band && !quantity)) {
      this.plot.clear();
      return;
    }
    this.plot.show({ ...choice, x, y, color, ...choice.band && quantity && { band: { ...choice.band, quantity } } });
  }

  async derive() {
    if (!this.results || !this.angles.length || this.busy || this.derivation !== 'idle') return;
    this.derivation = 'deriving';
    this.#readError = '';
    try {
      await this.results.derive(this.angles.map(channel => channel.column));
      if (this.session.closed) return;
      const added = derivedChannels(this.angles);
      this.channels = [...this.channels, ...added];
      this.quantities = [...this.quantities, ...quantitiesOf(added)];
      this.feed?.add(added);
      this.derivation = 'ready';
    } catch (cause) {
      if (!this.session.closed) { this.derivation = 'idle'; this.#report(cause); }
    }
  }

  #cancel() {
    if (!this.#run) return Promise.resolve();
    return this.#cancellation ??= this.#run.cancel().catch(cause => { this.#cancellation = undefined; throw cause; });
  }
  async cancel() {
    if (!this.busy) return;
    if (!this.#run) {
      this.#observer.stop();
      this.status = { state: 'cancelled', progress: null };
      this.session.advance();
      return;
    }
    try { await this.#cancel(); } catch (cause) { this.#report(cause); }
  }

  #closeRecording() {
    const closed = this.feed?.close();
    this.feed = this.plot = undefined;
    return closed;
  }
  stop() {
    this.#observer.stop();
    if (this.busy) {
      void this.#cancel().catch(() => {});
      this.status = { state: 'cancelled', progress: this.status.progress };
    }
    this.#viewer.stop();
  }

  close() {
    this.results?.close();
    const release = this.#releaseConnection;
    this.#releaseConnection = undefined;
    if (this.#run) void this.#run.release().catch(cause => console.error('Could not release results.', cause)).finally(release);
    else release?.();
    return this.#closeRecording();
  }
}
