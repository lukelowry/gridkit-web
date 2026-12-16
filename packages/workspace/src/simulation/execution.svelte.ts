import {
  isTerminal, outputIds, SolverError, type Artifact, type Channel, type ElementRef, type Run, type RunUpdate, type Solver,
} from 'solver';
import { load } from 'latkit';
import { errorMessage } from '../errors.js';
import { renderSignal } from '../preferences/renderer.js';
import { PlotFeed, type PlotChoice } from '../plot/plot-feed.svelte.js';
import { Feed, RunResults } from '../results/client.js';
import { RunFeed } from '../results/feed.svelte.js';
import { ValuesAt } from '../results/values.svelte.js';
import type { SelectedSolver } from '../solvers.svelte.js';
import { byElement, derivedChannels, outputsByTarget, quantitiesOf, type Quantity } from './channels.js';
import { recordingName } from './sampled.js';
import type { RunSession, Prepared } from './run.svelte.js';

/** One independent execution. A slow, failed or cancelled peer cannot block its recording. */
export class Execution {
  readonly data: string;
  readonly solver;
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
  values = $state.raw<ValuesAt>();
  results: RunResults | undefined;
  #readError = $state('');
  #run: Run | undefined;
  #observer = new Feed();
  #viewer = new Feed();
  #release: (() => void) | undefined;
  #cancellation: Promise<void> | undefined;

  constructor(private session: RunSession, target: SelectedSolver, index: number, inputsFor: (client: Solver) => Promise<Prepared>) {
    this.solver = target.choice;
    this.data = recordingName(index);
    const { connection } = target;
    let client = connection.value;
    this.#observer.start(async signal => {
      if (!client) {
        await connection.connect();
        signal.throwIfAborted();
        client = connection.value;
      }
      if (!client) throw new Error(connection.error || 'Solver unavailable.');
      this.revision = client.revision;
      const { channels, settings, files, tables, branches } = await inputsFor(client);
      if (target.loading) await target.loading;
      signal.throwIfAborted();
      const started = performance.now();
      const run = this.#run = client.start(settings, files);
      await run.accepted;
      signal.throwIfAborted();
      this.#release = connection.retain(client);
      session.accept();
      void run.artifacts.then(items => { if (!signal.aborted) this.artifacts = items; }, () => {});
      const results = this.results = new RunResults(run.results(), session.policy.packetBytes, session.context);
      this.values = new ValuesAt(results, () => session.playhead.time, session.advance, this.#report);
      this.retryOpening = () => {
        if (session.frozen) return;
        this.#viewer.stop();
        void this.#closeRecording()?.catch(cause => console.error('Could not release recording.', cause));
        this.openingError = '';
        this.opening = true;
        this.#viewer.start(async life => {
          await load({ signal: renderSignal(life) });
          life.throwIfAborted();
          const folder = await session.recordings();
          life.throwIfAborted();
          session.initialize(branches);
          this.feed = new RunFeed(tables, {
            results, folder, pendingBytes: session.policy.pendingBytes, updated: session.advance,
            time: () => session.multiple ? 0 : session.playhead.time,
            failed: cause => { if (!life.aborted) this.#recordingFailed(cause); },
          }, this.data);
          this.plot = new PlotFeed(this.feed, this.solver.address);
          this.opening = false;
          if (this.recorded) session.install(this);
          session.advance();
        }, this.#recordingFailed);
      };
      this.retryOpening();
      for await (const update of run.updates(signal)) {
        signal.throwIfAborted();
        const previous = this.status.progress;
        if (update.state === 'completed') this.elapsed = update.solveSeconds === undefined ? performance.now() - started : update.solveSeconds * 1000;
        this.status = update;
        if (!previous?.rows && this.recorded) {
          this.channels = channels;
          this.quantities = quantitiesOf(channels);
          session.install(this);
        } else if (previous && update.progress && previous.rows < update.progress.rows &&
            previous.range[1] <= session.playhead.time && update.progress.range[1] >= session.playhead.time) this.values.moved();
        session.advance();
      }
    }, cause => {
      const error = SolverError.of(cause);
      this.status = error.code === 'cancelled' ? { state: 'cancelled', progress: this.status.progress }
        : { state: 'failed', error, progress: this.status.progress };
      if (error.code === 'schema_changed') {
        this.#release?.();
        this.#release = undefined;
        if (client) connection.reconnect(client);
      }
      else if (this.results) void this.#cancel().catch(() => {});
      session.advance();
    });
  }

  retryOpening = () => {};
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
      if (this.session.frozen) return;
      const added = derivedChannels(this.angles);
      this.channels = [...this.channels, ...added];
      this.quantities = [...this.quantities, ...quantitiesOf(added)];
      this.feed?.add(added);
      this.derivation = 'ready';
    } catch (cause) {
      if (!this.session.frozen) { this.derivation = 'idle'; this.#report(cause); }
    }
  }

  async colorAt(quantity: Quantity, ref: ElementRef, frame: number, signal: AbortSignal) {
    const channel = byElement(quantity).get(ref.id);
    if (!channel || channel.element.collection !== ref.collection || !this.results) return null;
    const [value] = await this.results.valuesAt([channel.column], { row: frame }, signal);
    return value !== undefined && Number.isFinite(value) ? value : null;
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
  freeze() {
    this.#viewer.stop();
    this.values?.close();
    this.results?.close();
  }
  close() {
    this.#observer.stop();
    if (this.busy) {
      void this.#cancel().catch(() => {});
      this.status = { state: 'cancelled', progress: this.status.progress };
    }
    this.freeze();
    this.#release?.();
    this.#release = undefined;
    return this.#closeRecording();
  }
}
