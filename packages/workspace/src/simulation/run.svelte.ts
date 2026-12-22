import { caseStem, outputIds, studyFormat, type Channel, type ElementTarget, type Monitors, type SolverFile } from 'formats';
import { isTerminal, referenceRow, RunResults, SolverError, type Basis, type DerivedContext, type ExtentQuery, type TimeRange, type Artifact, type Run, type RunUpdate, type Solver } from 'solver';
import { load, type Data, type Source } from 'latkit';
import { basename } from 'library';
import type { Connection } from '../connection.svelte.js';
import { errorMessage } from '../errors.js';
import { renderSignal } from '../preferences/renderer.js';
import { Task } from '../task.js';
import { RunFeed } from '../results/feed.svelte.js';
import { openTileFolder, type TileFolder } from '../results/tiles.js';
import type { MonitoredTables } from '../case/protocol.js';
import type { StudyInput } from '../study/inputs.js';
import { studyDownload } from '../study/files.js';
import { ValuesAt, type TableReader } from '../results/values.svelte.js';
import { tableOf } from '../domain/data.js';
import { outputMeasure } from '../domain/measure.js';
import type { SampledExtent } from '../domain/mappings.js';
import type { Extent } from '../network/curve.js';
import { tableOfChannel, withFrequencies, outputsByTarget, quantitiesOf, type Quantity } from './channels.js';
import { switching } from './branches.js';
import { prepare, type RunRequest } from '../study/prepare.js';
import type { OpenCase } from '../case/open.svelte.js';
import type { SampledField } from './sampled.js';
import { PlotCamera, PlotFeed, type PlotChoice } from '../plot/plot-feed.svelte.js';
import { defaultMonitorOptions, type MonitorOptions, type PlotData, type PlotSeries, type PlotViewport } from '../plot/plot.js';
import type { ResultPolicy } from '../results/result-policy.js';
import { Playhead } from './playhead.svelte.js';
import { Trace, type TraceSelection } from '../plot/trace.svelte.js';

export interface RunPreferences {
  readonly basis: Basis;
  readonly speed: number;
  readonly selection?: TraceSelection | undefined;
}

/** One submitted study owns the recording used by the network, plot and State table. */
export class RunSession {
  #folder: Promise<TileFolder> | undefined;
  #tables?: MonitoredTables;
  status = $state.raw<RunUpdate>({ state: 'preparing', progress: null });
  get busy() { return !isTerminal(this.status.state); }
  get recorded() { return !!this.status.progress?.rows; }
  get error() { return this.status.state === 'failed' ? this.status.error.message : this.openingError || this.#readError; }
  artifacts = $state.raw<readonly Artifact[]>([]);
  quantities = $state.raw<readonly Quantity[]>([]);
  channels = $state.raw<readonly Channel[]>([]);
  readonly outputsByTarget = $derived(outputsByTarget(this.channels));
  #angles: readonly string[] = [];
  openingError = $state('');
  opening = $state(false);
  #feed = $state.raw<RunFeed>();
  #plotFeed = $state.raw<PlotFeed>();
  #reader: TableReader | undefined;
  #results = $state.raw<RunResults>();
  #readError = $state('');
  #run: Run | undefined;
  #observer = new Task();
  #viewer = new Task();
  #releaseConnection: (() => void) | undefined;
  #cancellation: Promise<void> | undefined;

  readonly policy: ResultPolicy;
  readonly context: DerivedContext;
  readonly opened: OpenCase;
  readonly caseName: string;
  readonly study: SolverFile;
  readonly state: StudyInput<'state'> | null;
  readonly partition: StudyInput<'partition'> | null;
  /** Resolved once the solver accepts the run, including implicit monitors from mappings. */
  submittedMonitors = $state.raw<Monitors['monitored_variables']>();
  readonly #path: string;
  get solverDownload() {
    const study = this.submittedMonitors ? { ...this.study, monitored_variables: this.submittedMonitors } : this.study;
    return studyDownload(study, this.#path, this.state, this.partition);
  }
  readonly events: readonly { time: number; label: string }[];
  readonly playhead = new Playhead(() => this.table.moved());
  readonly table = new ValuesAt(() => this.playhead.time);
  readonly trace: Trace;
  readonly #camera: PlotCamera;
  #choice: PlotChoice | undefined;
  readonly #submitted: TimeRange | undefined;
  readonly #offline: readonly string[];
  #switching: Data | undefined;
  #monitor = $state.raw(defaultMonitorOptions);
  #fields = $state.raw<readonly SampledField[] | null>(null);
  #valuesOf: ElementTarget | null = null;
  #valueRows: readonly string[] | null = null;
  #drawNetwork = false;
  #drawPlot = true;
  #clockBusy: boolean | undefined;
  #restored = false;
  closed = false;
  range = $state.raw<TimeRange>([0, 0]);
  live = $state(true);

  constructor(connection: Connection<Solver>, request: RunRequest, private carried: RunPreferences, policy: ResultPolicy) {
    this.opened = request.opened;
    this.caseName = basename(request.casePath);
    this.state = request.initial?.file ?? null;
    this.#offline = request.initial?.offline ?? [];
    this.partition = request.partition ?? null;
    const study = this.study = $state.snapshot(request.study);
    this.#path = request.casePath;
    const events = studyFormat.events(study), duration = studyFormat.duration(study);
    if (duration !== undefined) this.#submitted = [0, duration];
    this.events = events.flatMap(({ label, time }) => label && time !== undefined ? [{ time, label }] : []);
    this.context = { baseHz: this.opened.document.details.baseHz, events: events.flatMap(e => e.time === undefined ? [] : [e.time]) };
    this.#camera = new PlotCamera({ timeline: () => this.timeline, time: () => this.playhead.time });
    this.trace = new Trace(carried.basis, { quantities: () => this.quantities, changed: moved => {
      if (moved) this.#feed?.measureFrom(this.trace.reference);
      this.#showPlot();
    } });
    this.playhead.speed = carried.speed;
    this.policy = policy;
    this.playhead.follow();
    this.#start(connection, request);
  }

  #start(connection: Connection<Solver>, request: RunRequest) {
    let client = connection.value;
    const failed = (error: unknown) => {
      if (!this.recorded) {
        this.#releaseConnection?.();
        this.#releaseConnection = undefined;
      }
      if (client && SolverError.of(error).code === 'schema_changed') connection.reconnect(client);
    };
    this.#observer.start(async signal => {
      if (!client) {
        await connection.connect();
        signal.throwIfAborted();
        client = connection.value;
      }
      if (!client) throw new Error(connection.error || 'Solver unavailable.');
      signal.throwIfAborted();
      const { monitors, settings, files, tables } = await prepare(client, { ...request, study: this.study });
      signal.throwIfAborted();
      if (connection.value !== client) throw new Error(connection.error || 'The solver changed. Run the simulation again.');
      const { channels } = monitors;
      if (!channels.length) throw new Error('Select at least one signal.');
      const run = this.#run = client.start(settings, files);
      await run.accepted;
      signal.throwIfAborted();
      this.#releaseConnection = connection.retain(client);
      this.submittedMonitors = monitors.monitored_variables;
      // What a run made is named for its case, as the solver file it ran is.
      const stem = caseStem(this.caseName);
      void run.artifacts.then(items => { if (!signal.aborted) this.artifacts = items.map(item => ({ ...item, file: `${stem}.${item.file}` })); }, () => {});
      this.#tables = tables;
      this.#angles = channels.filter(c => c.element.collection === 'buses' && c.output === outputIds.angle).map(c => c.column);
      this.retryOpening();
      for await (const update of run.updates(signal)) {
        signal.throwIfAborted();
        const previous = this.status.progress;
        this.status = update;
        if (update.state === 'failed') failed(update.error);
        if (!previous?.rows && this.recorded) {
          this.channels = withFrequencies(channels);
          this.quantities = quantitiesOf(this.channels);
          this.#install();
        } else if (previous && update.progress && previous.rows < update.progress.rows &&
            previous.range[1] <= this.playhead.time && update.progress.range[1] >= this.playhead.time) this.table.moved();
        this.advance();
      }
    }, cause => {
      const error = SolverError.of(cause);
      this.status = error.code === 'cancelled' ? { state: 'cancelled', progress: this.status.progress }
        : { state: 'failed', error, progress: this.status.progress };
      failed(error);
      this.advance();
    });
  }

  retryOpening = () => {
    const run = this.#run;
    if (this.closed || !run || !this.#tables) return;
    this.#viewer.stop();
    void this.#closeRecording()?.catch(cause => console.error('Could not release recording.', cause));
    this.openingError = '';
    this.opening = true;
    this.#viewer.start(async signal => {
      if (!this.#results || this.#results.closed) {
        const port = await run.results();
        if (signal.aborted) { port.close(); return; }
        this.#results = new RunResults(port, this.policy.packetBytes, { ...this.context, angles: this.#angles });
        this.#reader = { results: this.#results, range: () => this.status.progress?.range, failed: this.#report };
      }
      await load({ workers: true, signal: renderSignal(signal) });
      signal.throwIfAborted();
      const folder = await (this.#folder ??= openTileFolder().catch(cause => { this.#folder = undefined; throw cause; }));
      signal.throwIfAborted();
      const feed = new RunFeed(this.#tables!, {
        results: this.#results, folder, pendingBytes: this.policy.pendingBytes, updated: this.advance,
        time: () => this.playhead.time, failed: cause => { if (!signal.aborted) this.#recordingFailed(cause); },
      });
      const plot = new PlotFeed(feed);
      this.playhead.initialize();
      this.#switching ??= switching(this.opened.document, studyFormat.events(this.study), this.#offline);
      this.#feed = feed;
      this.#plotFeed = plot;
      this.opening = false;
      if (this.recorded) this.#install();
      this.advance();
    }, this.#recordingFailed);
  };
  #report = (cause: unknown) => { this.#readError = errorMessage(cause); this.advance(); };
  #recordingFailed = (cause: unknown) => {
    this.opening = false;
    this.openingError = errorMessage(cause);
    this.advance();
  };

  get preferences(): RunPreferences {
    return { basis: this.trace.basis, speed: this.playhead.speed,
      selection: this.#restored ? this.trace.selection : this.carried.selection };
  }

  get failed() { return this.status.state === 'failed'; }
  get cancelled() { return this.status.state === 'cancelled'; }
  get openingResults() { return !this.plot && this.opening; }
  get timeline(): TimeRange {
    return this.#submitted ?? [this.range[0], Math.max(this.range[1], this.status.progress?.range[1] ?? 0)];
  }
  get following() { return this.live && this.busy; }
  get playing() { return this.following || this.playhead.playing; }
  get sources(): Source[] {
    return [...this.#feed?.sources ?? [], ...this.#switching ? [this.#switching] : []];
  }
  get networkReady() { return !!this.#feed?.ready && this.recorded; }
  get networkPending() { return !this.networkReady && !this.openingError && (this.busy || this.recorded); }
  get outputs() {
    const feed = this.#feed;
    if (!feed || feed.networkThrough < this.range[1] && this.playhead.time > feed.networkThrough) return [];
    return feed.outputs;
  }
  get values() { return this.table.current; }
  get plotThrough() { return this.#plotFeed?.through; }
  get plotPending() { return !this.closed && this.recorded && !!this.#plotFeed && !this.#plotFeed.ready && !this.openingError; }
  get plotViews() { return [...this.playhead.views].filter(view => 'x' in view.camera); }
  get plotOpening() { return this.#camera.opening; }
  plot = $state.raw<PlotData>();
  #drawn?: PlotSeries;
  #refreshPlot() {
    const drawn = this.#plotFeed?.plot, choice = this.#choice;
    if (!drawn || !choice) { this.plot = undefined; return; }
    if (!this.#plotFeed?.ready) return;
    this.#camera.show(choice);
    const camera = this.#camera.camera!;
    if (this.plot?.camera === camera && this.#drawn === drawn) return;
    this.#drawn = drawn;
    this.plot = { ...drawn, baseHz: this.context.baseHz, camera, timeline: this.timeline };
  }

  get hasSwitching() { return !!this.#switching; }

  #install() {
    if (!this.#restored) {
      this.#restored = true;
      this.trace.restore(this.carried.selection);
    }
    this.#feed?.start(this.channels, this.quantities, this.trace.reference);
    this.#feed?.want(this.#fields ?? []);
    this.showValues(this.#valuesOf, this.#valueRows);
    this.#showPlot();
  }

  draw(network: boolean, plot: boolean) {
    this.#drawNetwork = network;
    this.#drawPlot = plot;
    this.advance();
  }

  advance = () => {
    if (this.closed || !this.recorded) return;
    const progress = this.status.progress!;
    this.#plotFeed?.update();
    this.#refreshPlot();
    if (!this.error && ((this.#drawNetwork && (!this.#fields || !this.#feed?.ready)) ||
      (this.#drawPlot && !this.#plotFeed?.ready))) return;
    const through = Math.min(this.#drawNetwork ? this.#feed?.networkThrough ?? Infinity : Infinity,
      this.#drawPlot ? this.plotThrough ?? Infinity : Infinity);
    const start = progress.range[0], end = Math.max(Number.isFinite(through) ? through : progress.range[1], this.range[1]);
    if (this.range[0] !== start || this.range[1] !== end || this.#clockBusy !== this.busy) {
      this.range = [start, end];
      this.#clockBusy = this.busy;
      this.playhead.extent(this.range, this.busy);
    }
  };

  sample(fields: readonly SampledField[]) {
    if (this.closed || this.#fields === fields) return;
    this.#fields = fields;
    this.#feed?.want(fields);
    this.advance();
  }

  /** What reads the bounds of `field` of `target` over a window of the recording; null where nothing is recorded of it. */
  #extents({ target, field, magnitude }: SampledExtent) {
    const results = this.#results, { output, basis } = outputMeasure(field);
    const table = 'channels' in target ? target.scope : tableOf(target);
    if (!results || !table) return null;
    const channels = 'channels' in target ? target.channels : this.channels.filter(c => c.output === output && tableOfChannel(c) === table);
    const columns = channels.map(c => c.column);
    if (!columns.length) return null;
    const reference = referenceRow(basis === 'value' ? null : this.trace.reference);
    return (window: ExtentQuery['window'], signal: AbortSignal) => results.extent({ columns, basis, reference, magnitude, window }, signal);
  }

  /** The bounds of the rows recorded so far, or at the time shown. */
  async extent(of: SampledExtent, signal: AbortSignal): Promise<Extent | null> {
    const read = this.#extents(of), rows = this.status.progress?.rows ?? 0;
    return read && rows ? read(of.domain === 'all' ? { from: 0, count: rows } : { at: this.playhead.time }, signal) : null;
  }

  /** Follows those bounds in an effect. Extend a growing range once per row and coalesce seeks while a read is in flight. */
  watchExtent(of: SampledExtent, signal: AbortSignal, update: (bounds: Extent | null) => void, failed: (cause: unknown) => void) {
    const whole = of.domain === 'all', extent = this.#extents(of);
    if (!extent) return;
    let next = 0, rows = 0, at = 0, reading = false, dirty = false;
    let bounds: Extent | null = null;
    const read = async () => {
      reading = true;
      try {
        while (dirty && !signal.aborted) {
          dirty = false;
          const end = rows;
          if (whole && end <= next) break;
          const window = whole ? { from: next, count: end - next } : { at };
          const range = await extent(window, signal);
          if (signal.aborted) return;
          next = end;
          if (!whole || !bounds) bounds = range;
          else if (range) bounds = [Math.min(bounds[0], range[0]), Math.max(bounds[1], range[1])];
          update(bounds);
        }
      } catch (cause) { if (!signal.aborted) failed(cause); }
      finally { reading = false; }
    };
    $effect(() => {
      rows = this.status.progress?.rows ?? 0;
      if (!whole) at = this.playhead.time;
      dirty = true;
      if (rows && !reading) void read();
    });
  }

  showValues(target: ElementTarget | null, rows: readonly string[] | null = null) {
    if (this.closed) return;
    this.#valueRows = rows;
    this.#valuesOf = target;
    this.table.show(target, this.#reader, this.channels, rows);
  }

  configureMonitor(monitor: MonitorOptions) {
    const previous = this.#monitor;
    this.#monitor = monitor;
    this.#camera.configure(monitor);
    this.#refreshPlot();
    if (this.closed) return;
    const color = this.trace.color;
    if (color && (previous.colorBy !== monitor.colorBy || !this.trace.canColor(color))) { this.trace.selectColor(null); return; }
    // Display and grouping can change which series the plot records. Styling only affects the scene.
    if (previous.display !== monitor.display || previous.groupBy !== monitor.groupBy) this.#showPlot();
  }

  #showPlot() {
    const choice = this.trace.choice(this.#monitor);
    this.#choice = choice ?? undefined;
    if (choice) this.#plotFeed?.show(choice);
    else this.#plotFeed?.clear();
    this.#refreshPlot();
  }

  viewport(viewport: PlotViewport) { this.#camera.viewport(viewport); }
  fit() { this.#camera.fit(); this.#refreshPlot(); }

  /** Follows the run as it records. */
  follow() {
    this.live = true;
    this.playhead.follow();
  }

  seek(time: number) {
    if (this.closed || !Number.isFinite(time)) return;
    this.live = false;
    this.playhead.pause();
    this.playhead.show(Math.max(this.range[0], Math.min(this.range[1], time)));
  }

  play(playing: boolean) {
    this.live = false;
    if (!playing) { this.playhead.pause(); return; }
    if (this.playhead.time >= this.range[1]) this.playhead.show(this.range[0]);
    this.playhead.play();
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
      this.advance();
      return;
    }
    try { await this.#cancel(); } catch (cause) { this.#report(cause); }
  }

  #closeRecording() {
    const closed = this.#feed?.close();
    this.#feed = this.#plotFeed = undefined;
    return closed;
  }
  close(next?: Playhead) {
    if (this.closed) return;
    this.closed = true;
    this.table.close();
    this.#observer.stop();
    if (this.busy) {
      void this.#cancel().catch(() => {});
      this.status = { state: 'cancelled', progress: this.status.progress };
    }
    this.#viewer.stop();

    const release = async () => {
      this.#switching?.destroy();
      this.#results?.close();
      if (this.#run) void this.#run.release().catch(cause => console.error('Could not release results.', cause)).finally(this.#releaseConnection);
      else this.#releaseConnection?.();
      try { await this.#closeRecording(); }
      finally { await (await this.#folder)?.close(); }
    };
    if (next) next.afterSwap(this.playhead, release);
    else void release().catch(cause => console.error('Could not release the recordings.', cause));
    this.playhead.close();
  }
}
