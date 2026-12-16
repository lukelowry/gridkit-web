import { studyDownload } from '../study/files.js';
import type { SolverChoice } from '../solvers.svelte.js';
import {
  studyFormat, inputOf, isTerminal, outputIds, SolverError, withInputs, type Artifact, type Channel, type ElementRef,
  type ElementTarget, type Progress, type Run, type Solver, type SolverFile, type TimeRange,
  type WantedOutput,
} from 'solver';
import { type StudyInput } from '../study/inputs.js';
import { basename } from 'library';
import { load, type Data, type Source } from 'latkit';
import type { Basis } from '../domain/measure.js';
import { errorMessage } from '../errors.js';
import { type Download } from '../downloads.js';
import { renderSignal } from '../preferences/renderer.js';
import { byElement, derivedChannels, outputsByTarget, quantitiesOf, type Quantity } from './channels.js';
import { switching } from './branches.js';
import { runFiles, type ReadFile } from '../study/compile.js';
import { caseFile, type OpenCase } from '../case/open.svelte.js';
import type { RecordedOutput, SampledField } from './sampled.js';
import { PlotFeed } from '../plot/plot-feed.svelte.js';
import { defaultMonitorOptions, type MonitorOptions, type PlotViewport } from '../plot/plot.js';
import type { ResultPolicy } from '../results/result-policy.js';
import { Playhead } from './playhead.svelte.js';
import { RunFeed } from '../results/feed.svelte.js';
import { openRecordingFolder, type RecordingFolder } from '../results/recording.js';
import { Feed, RunResults } from '../results/client.js';
import { ValuesAt, type RunValues } from '../results/values.svelte.js';
import { Trace, type TraceSelection } from '../plot/trace.svelte.js';

/** The state a run starts from: its file, which the solver is given, and its values, which the views read. */
export interface InitialState { readonly file: StudyInput<'state'>; readonly offline: readonly string[] }
/** What one run's viewer carries into the next, so runs compare as they replace each other. */
export interface RunPreferences { readonly basis: Basis; readonly speed: number; readonly selection?: TraceSelection | undefined }
/** A run of the open case's `study`, from `initial` or what the case itself holds, recording what the views read of it (`wanted`). */
export interface RunRequest {
  readonly solver: Pick<SolverChoice, 'name' | 'address'>;
  readonly opened: OpenCase;
  /** The open case's full path within its library. */
  readonly casePath: string;
  readonly initial: InitialState | null;
  readonly partition?: StudyInput<'partition'> | null;
  readonly study: SolverFile;
  readonly wanted: readonly WantedOutput[];
  /** Where it reads the inputs beside its case, when it was opened from a library. */
  readonly readInput?: ReadFile | undefined;
}
/** What a run tells whoever started it. */
export interface RunHooks {
  /** The solver has taken it. */
  submitted?(): void;
  /** Keep the solver available for this recording until the run closes. */
  retain?(): () => void;
  /** What it recorded is first ready to show. */
  present?(run: RunSession): void;
  /** The connected solver changed: it reconnects, and the run can be tried again. */
  schemaChanged?(): void;
}

/**
 * One submitted run and everything shown of it: created as it starts and thrown away whole, so a late callback can only reach
 * an object nothing shows any more. It wires what owns each part: the `playhead` the time, the run's feed what every view
 * draws, one recording of the run in the session's folder, the `trace` what the plot shows of it, the plot feed how it reads
 * that, and its values what the State table shows.
 */
export class RunSession {
  readonly #submitted: TimeRange | undefined;
  /** Submitted time span, or the furthest extent reported or recorded when the solver decides the duration. */
  get timeline(): TimeRange {
    if (this.#submitted) return this.#submitted;
    const reported = this.#progress?.range;
    return reported && reported[1] > this.range[1] ? reported : this.range;
  }
  /** The study it ran, as a solver file to keep beside its case. */
  readonly solverDownload: Download;
  readonly solver: RunRequest['solver'];
  readonly state: StudyInput<'state'> | null;
  readonly partition: StudyInput<'partition'> | null;
  readonly study: SolverFile;
  /** The submitted events, as the scrubber marks them. */
  readonly events: readonly { time: number; label: string }[];
  readonly playhead: Playhead;
  /** A failed run offers retry; result-reading errors preserve the completed run. */
  failed = $state(false);
  cancelled = $state(false);
  #solverError = $state('');
  #derivationError = $state('');
  #viewerError = $state('');
  openingError = $state('');
  openingResults = $state(false);
  #openViewer: (() => void) | undefined;
  get error() { return this.#solverError || this.openingError || this.#viewerError || this.#derivationError; }
  busy = $state(true);
  quantities = $state.raw<readonly Quantity[]>([]);
  derivation = $state<'idle' | 'deriving' | 'ready'>('idle');
  /** Only channels whose samples the run can read. */
  channels = $state.raw<readonly Channel[] | null>(null);
  #angles = $derived(this.quantities.find(q => q.output === outputIds.angle && q.channels[0]?.element.collection === 'buses')?.channels ?? []);
  get hasFrequencyInput() { return this.recorded && this.#angles.length > 0; }
  readonly outputsByTarget = $derived(this.channels && outputsByTarget(this.channels));
  /** What the run offers to download, once it has ended. */
  artifacts = $state.raw<readonly Artifact[]>([]);
  range = $state.raw<TimeRange>([0, 0]);
  /** Whether the time shown follows the run as it records. */
  live = $state(true);
  /** What the plot traces of it. */
  readonly trace: Trace;
  #feed = $state.raw<RunFeed>();
  #plotFeed = $state.raw<PlotFeed>();
  #values = $state.raw<ValuesAt>();
  /** The class the State table shows, whose values the run reads. */
  #valueRows: readonly string[] | null = null;
  #valuesOf: ElementTarget | null = null;
  #progress = $state.raw<Progress | null>(null);
  #clockBusy: boolean | undefined;
  recorded = $state(false);
  #fields: readonly SampledField[] | null = null;
  #drawNetwork = false;
  #drawPlot = true;
  #frozen = false;

  /** Whether the time shown is moving with a run still recording. */
  get following() { return this.live && this.busy; }
  get playing() { return this.following || this.playhead.playing; }
  /** What the network draws of the run; the session owns them. */
  get sources(): Source[] { return [...this.#feed?.sources ?? [], ...this.#switching ? [this.#switching] : []]; }
  get networkReady() { return this.#feed?.ready ?? false; }
  /** The outputs the network has installed, which its scene reads. */
  get outputs(): readonly RecordedOutput[] { return this.#feed?.outputs ?? []; }
  /** What the State table shows of the run: what it records of the class shown, at the time shown, once read. */
  get values(): RunValues | null { return this.#values?.current ?? null; }
  get plotPending() { return !!this.#plotFeed && !this.#plotFeed.ready && !this.openingError && !this.#frozen; }
  get plot() { return this.#plotFeed?.plot; }
  /** Where the plot opens when it is drawn again: where gestures last left its camera. */
  get plotOpening(): PlotViewport { return this.#plotFeed?.opening ?? { x: this.timeline, y: null }; }
  #execution: Run | undefined;
  #cancellation: Promise<void> | undefined;
  #results: RunResults | undefined;
  #folder: RecordingFolder | undefined;
  #switching: Data | undefined;
  #observer = new Feed();
  #viewer = new Feed();
  #monitor = $state.raw(defaultMonitorOptions);

  readonly opened: OpenCase;

  #present: RunHooks['present'];
  #release: (() => void) | undefined;

  /** Runs `request` on `client`, its viewer starting as `carried` left the last. */
  constructor(client: Solver, request: RunRequest, carried: RunPreferences, policy: ResultPolicy, hooks: RunHooks = {}) {
    const { opened, casePath, initial, wanted, readInput } = request, { submitted, schemaChanged } = hooks;
    this.#present = hooks.present;
    // The study as it is now: later settings never change what runs.
    this.opened = opened;
    this.solver = request.solver;
    const document = opened.document, state = this.state = initial?.file ?? null;
    const study: SolverFile = this.study = $state.snapshot(request.study);
    const partition = this.partition = request.partition ?? null;
    this.solverDownload = studyDownload(study, casePath, state, partition);
    // Compiled now, so an invalid case fails the run, not the click that asked for it.
    const compiled = (async () => {
      const { name, ...recording } = await opened.ask('compile', { wanted });
      return { ...recording, file: caseFile(opened, name) };
    })();
    const events = studyFormat.events(study);
    const duration = studyFormat.duration(study);
    if (duration !== undefined) this.#submitted = [0, duration];
    this.events = events.flatMap(({ label, time }) => label && time !== undefined ? [{ time, label }] : []);
    this.trace = new Trace(carried.basis, { quantities: () => this.quantities, frozen: () => this.#frozen, changed: moved => {
      if (moved) this.#feed?.measureFrom(this.trace.reference);
      this.#showPlot();
    } });
    this.playhead = new Playhead(() => this.#values?.moved());
    this.playhead.speed = carried.speed;
    this.playhead.follow();
    this.#observer.start(async signal => {
      const { channels, file, branches, tables } = await compiled;
      // A solver file that names no case runs the open one.
      signal.throwIfAborted();
      const { settings, files } = await studyFormat.prepare(
        inputOf(study, 'case') === undefined ? withInputs(study, { case: basename(casePath) }) : study,
        runFiles(casePath, file, state, partition, readInput));
      signal.throwIfAborted();
      const run = this.#execution = client.start(settings, files);
      await run.accepted;
      signal.throwIfAborted();
      this.channels = channels;
      submitted?.();
      void run.artifacts.then(artifacts => { if (!signal.aborted) this.artifacts = artifacts; }, () => {});
      const report = (cause: unknown) => {
        if (this.#frozen) return;
        this.#viewerError = errorMessage(cause);
        this.#advance();
      };
      // One worker reads the run's results for everything shown of it; the State table reads them without the views.
      const results = this.#results = new RunResults(run.results(), policy.packetBytes, { baseHz: document.details.baseHz, events: events.map(event => event.time).filter(time => typeof time === 'number') });
      const updated = () => this.#advance(), time = () => this.playhead.time;
      this.#values = new ValuesAt(results, time, updated, report);
      const recordingFailed = (cause: unknown) => {
        if (this.#frozen) return;
        this.openingResults = false;
        this.openingError = errorMessage(cause);
        this.#advance();
      };
      const openViewer = async (life: AbortSignal) => {
        this.openingResults = true;
        await load({ signal: renderSignal(life) });
        life.throwIfAborted();
        const folder = await openRecordingFolder();
        if (life.aborted || this.#frozen) { await folder.close(); return; }
        this.#folder = folder;
        this.playhead.initialize();
        const recording = { results, folder, pendingBytes: policy.pendingBytes, updated, time,
          failed: (cause: unknown) => { if (!life.aborted) recordingFailed(cause); } };
        this.#feed = new RunFeed(tables, recording);
        this.#plotFeed = new PlotFeed(this.#feed, { baseHz: document.details.baseHz, timeline: () => this.timeline, time });
        this.#plotFeed.configure(this.#monitor);
        if (this.#fields) this.#feed.want(this.#fields);
        this.#switching ??= switching(branches, events,
          new Set(initial?.offline.flatMap(id => branches.get(id) ?? [])));
        if (this.recorded) {
          this.#feed.start(this.channels ?? [], this.quantities, this.trace.reference);
          this.#showPlot();
        }
        this.openingResults = false;
        this.#advance();
      };
      this.#openViewer = () => this.#viewer.start(openViewer, recordingFailed);
      this.#openViewer();
      for await (const update of run.updates(signal)) {
        signal.throwIfAborted();
        this.failed = update.state === 'failed';
        if (update.state === 'cancelled') this.cancelled = true;
        this.busy = !isTerminal(update.state);
        if (update.state === 'failed') this.#solverError = update.error.message;
        if (update.progress) {
          const previous = this.#progress;
          this.#progress = update.progress;
          // A switch can append a second row at the same time without moving the clock.
          if (previous && previous.rows < update.progress.rows && previous.range[1] === this.playhead.time &&
              (!this.live || update.progress.range[1] === this.playhead.time)) this.#values?.moved();
        }
        if (!this.recorded && update.progress?.rows) {
          this.#release = hooks.retain?.();
          this.recorded = true;
          this.quantities = quantitiesOf(channels);
          this.trace.restore(carried.selection);
          this.#feed?.start(this.channels ?? [], this.quantities, this.trace.reference);
          this.#values?.show(this.#valuesOf, this.channels ?? [], this.#valueRows);
          this.#showPlot();
        }
        this.#advance();
        if (update.state === 'completed' && this.trace.awaitingFrequency) void this.computeDerivedSignals();
      }
    }, cause => {
      this.busy = false;
      this.playhead.pause();
      if (cause instanceof SolverError && cause.code === 'cancelled') { this.cancelled = true; return; }
      this.#solverError = errorMessage(cause);
      this.failed = true;
      if (cause instanceof SolverError && cause.code === 'schema_changed') { schemaChanged?.(); return; }
      // An accepted run can outlive a lost connection.
      if (this.channels) void this.#cancelExecution().catch(() => {});
    });
  }

  /** Reopen the recordings of this execution, including after the solver finishes. */
  retryOpening() {
    if (this.#frozen || !this.openingError) return;
    this.#viewer.stop();
    this.#closeRecordings();
    this.openingError = '';
    this.#openViewer?.();
  }

  /** Only the surfaces on screen constrain live time. A feed with no selected series has no time limit. */
  draw(network: boolean, plot: boolean) {
    this.#drawNetwork = network;
    this.#drawPlot = plot;
    this.#advance();
  }

  #advance() {
    if (this.#frozen || !this.recorded || !this.#progress) return;
    // A choice the plot was asked for draws once the run's recording holds it.
    this.#plotFeed?.update();
    const network = this.#drawNetwork, plot = this.#drawPlot;
    const ready = (!network || (this.#fields !== null && this.#feed?.ready)) && (!plot || this.#plotFeed?.ready);
    if (!ready && !this.#viewerError && !this.openingError) return;
    const [start, reported] = this.#progress.range;
    // Rows and status arrive independently. Follow what every visible view can
    // draw, even when its last batch arrived before the next status update.
    const through = Math.min(network ? this.#feed?.networkThrough ?? Infinity : Infinity,
      plot ? this.#plotFeed?.through ?? Infinity : Infinity);
    const end = Number.isFinite(through) ? through : Math.max(reported, this.range[1]);
    const moved = this.range[0] !== start || this.range[1] !== end;
    if (moved) this.range = [start, end];
    if (moved || this.#clockBusy !== this.busy) {
      this.#clockBusy = this.busy;
      this.playhead.extent(this.range, this.busy);
    }
    if (ready && !this.openingResults && !this.openingError && this.#present && (!this.#valuesOf || this.#values?.ready)) {
      const present = this.#present;
      this.#present = undefined;
      present(this);
    }
  }

  /** The solver retains only its newest run. Keep the displayed tiles and clock, and end reads of the previous run. */
  freeze() {
    if (this.#frozen) return;
    this.#frozen = true;
    this.#viewer.stop();
    this.live = false;
    this.playhead.pause();
    this.#values?.close();
    this.#results?.close();
  }

  /** Installs the sampled fields the network's scene reads. */
  sample(fields: readonly SampledField[]) {
    if (this.#fields === fields) return;
    this.#fields = fields;
    this.#feed?.want(fields);
    this.#advance();
  }
  /** Reads what the run records of `target` at the time shown, for the State table; null reads nothing. */
  showValues(target: ElementTarget | null, rows: readonly string[] | null = null) {
    if (this.#frozen || (this.#valuesOf === target && this.#valueRows === rows)) return;
    this.#valueRows = rows;
    this.#valuesOf = target;
    if (this.recorded) this.#values?.show(target, this.channels ?? [], rows);
    this.#advance();
  }

  /** Publish both frequencies together after the worker finishes. Computing them leaves the current plot in place. */
  async computeDerivedSignals() {
    if (this.busy || this.#frozen || !this.hasFrequencyInput || this.derivation !== 'idle' || !this.#results) return;
    this.derivation = 'deriving';
    this.#derivationError = '';
    try {
      await this.#results.derive(this.#angles.map(channel => channel.column));
    } catch (cause) {
      if (!this.#frozen) {
        this.#derivationError = errorMessage(cause);
        this.derivation = 'idle';
      }
      return;
    }
    if (this.#frozen) return;
    const added = derivedChannels(this.#angles);
    this.quantities = [...this.quantities, ...quantitiesOf(added)];
    this.channels = [...this.channels!, ...added];
    this.derivation = 'ready';
    this.#feed?.add(added);
    this.trace.resumeFrequency();
    this.#values?.show(this.#valuesOf, this.channels, this.#valueRows);
  }

  configureMonitor(monitor: MonitorOptions) {
    const previous = this.#monitor;
    this.#monitor = monitor;
    this.#plotFeed?.configure(monitor);
    if (this.#frozen) return;
    const color = this.trace.color;
    if (color && (previous.colorBy !== monitor.colorBy || !this.trace.canColor(color))) { this.trace.selectColor(null); return; }
    // Display and grouping can change which series the plot records. Styling only affects the scene.
    if (previous.display !== monitor.display || previous.groupBy !== monitor.groupBy) this.#showPlot();
  }

  #showPlot() {
    const choice = this.trace.choice(this.#monitor);
    if (choice) this.#plotFeed?.show(choice);
  }

  /** `quantity`'s value of `ref` in `frame` of the recording, which holds a frame per row of the run; null where it records none. */
  async colorAt(quantity: Quantity, ref: ElementRef, frame: number, signal: AbortSignal): Promise<number | null> {
    const channel = byElement(quantity).get(ref.id);
    if (!channel || channel.element.collection !== ref.collection || !this.#results) return null;
    const [value] = await this.#results.valuesAt([channel.column], { row: frame }, signal);
    return value !== undefined && Number.isFinite(value) ? value : null;
  }

  viewport(viewport: PlotViewport) { this.#plotFeed?.viewport(viewport); }
  fit() { this.#plotFeed?.fit(); }

  /** Follows the run as it records. */
  follow() {
    this.live = true;
    this.playhead.follow();
  }

  seek(time: number) {
    if (this.#frozen || !Number.isFinite(time)) return;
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

  /** An acknowledgement can arrive before terminal status. Stop and disposal share that request. */
  #cancelExecution(): Promise<void> {
    if (!this.#execution) return Promise.resolve();
    return this.#cancellation ??= this.#execution.cancel().catch(cause => {
      this.#cancellation = undefined;
      throw cause;
    });
  }

  async cancel() {
    this.cancelled = true;
    try { await this.stop(); } catch (cause) { this.cancelled = false; this.#solverError = errorMessage(cause); }
  }

  #closeRecordings() {
    const closed = this.#feed?.close(), folder = this.#folder;
    this.#feed = undefined;
    this.#plotFeed = undefined;
    void Promise.resolve(closed).finally(() => folder?.close()).catch(cause => console.error('Could not release the recording.', cause));
    this.#folder = undefined;
  }

  /** Stops everything the session runs and releases what it holds, cancelling a run still going. */
  close() {
    this.#frozen = true;
    this.#observer.stop();
    this.#viewer.stop();
    this.playhead.close();
    if (this.busy) void this.#cancelExecution().catch(() => {});
    this.busy = false;
    this.#closeRecordings();
    this.#switching?.destroy();
    this.#values?.close();
    this.#results?.close();
    this.#release?.();
    this.#release = undefined;
  }

  /** Asks the solver to stop, and waits for its answer. */
  async stop() {
    if (!this.busy) return;
    if (!this.#execution) { this.#observer.stop(); this.busy = false; return; }
    await this.#cancelExecution();
  }
}
