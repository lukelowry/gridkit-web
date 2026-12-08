import { isTerminal, SolverError, type Artifact, type Run, type Solver, type TimeRange } from '@gridkit/solver';
import type { CaseDocument, ElementTarget } from '@gridkit/library';
import { load, type Data, type Source } from 'latkit';
import { percentable, type Basis } from '../domain/measure.js';
import { errorMessage } from '../ui/errors.js';
import type { Download } from '../ui/files.js';
import { renderSignal } from '../ui/latkit.js';
import { derivedChannels, outputsByTarget, quantitiesOf, type Quantity } from './channels.js';
import { derivedInput, derivedOutput } from './derived.js';
import { switching } from './branches.js';
import { compile, solverFile, studyDownload, switchable, type Channel, type SimulationEvent, type StateFile, type Study, type WantedOutput } from '@gridkit/library/gridkit';
import type { RecordedOutput, SampledField } from './sampled.js';
import { Coordinates, canColorChannels, overlap } from './coordinates.svelte.js';
import { PlotFeed } from './plot-feed.svelte.js';
import { defaultMonitorOptions, timeOnX, type MonitorOptions, type PlotViewport } from './plot.js';
import type { ResultPolicy } from './result-policy.js';
import { Playhead } from './playhead.svelte.js';
import { NetworkFeed } from './network-feed.svelte.js';
import { openRecordingFolder, type RecordingFolder } from './recording.js';
import { Feed, RunResults } from './results.js';
import { ValuesAt, type RunValues } from './values.svelte.js';

/** What one run's viewer carries into the next, so runs compare as they replace each other. */
export interface RunPreferences { readonly basis: Basis; readonly speed: number }
type Axis = 'x' | 'y';
type Axes = Record<Axis, Quantity | null>;
type PlotSelection = Record<Axis | 'color', string | null>;

/**
 * One submitted run and everything shown of it: created as it starts and thrown away whole, so a late callback can only reach
 * an object nothing shows any more. It wires what owns each part: the `playhead` the time, the network feed what the network
 * draws, the plot feed what the plot draws, each a recording of the run in the session's folder, and its values what the State
 * table shows.
 */
export class RunSession {
  /** Submitted duration, independent of available results and editable settings. */
  readonly timeline: TimeRange;
  /** The study it ran, as a solver file to keep beside its case. */
  readonly solverDownload: Download;
  readonly study: Study;
  /** The submitted events, as the scrubber marks them. */
  readonly events: readonly SimulationEvent[];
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
  /** The recording needs its table layout up front, including empty tables for optional frequencies. */
  #plotQuantities = $state.raw<Quantity[]>([]);
  derivation = $state<'idle' | 'deriving' | 'ready'>('idle');
  readonly quantities = $derived(this.derivation === 'ready' ? this.#plotQuantities : this.#plotQuantities.filter(q => !derivedOutput(q.output)));
  /** Only channels whose samples the run can read. */
  channels = $state.raw<readonly Channel[] | null>(null);
  #angles = $derived(this.channels?.filter(c => c.element.collection === 'buses' && c.output === derivedInput) ?? []);
  get hasFrequencyInput() { return this.recorded && this.#angles.length > 0; }
  readonly outputsByTarget = $derived(this.channels && outputsByTarget(this.channels));
  /** What the run offers to download, once it has ended. */
  artifacts = $state.raw<readonly Artifact[]>([]);
  range = $state.raw<TimeRange>([0, 0]);
  /** Whether the time shown follows the run as it records. */
  live = $state(true);
  /** A null axis reads solver time. */
  axes = $state.raw<Axes>({ x: null, y: null });
  colorQuantity = $state.raw<Quantity | null>(null);
  coordinates = $state.raw<Coordinates>();
  /** How the plot measures its quantity. */
  basis = $state<Basis>('value');
  /** The time deviations are measured from, or the first sample without one. */
  reference = $state<number | null>(null);
  #network = $state.raw<NetworkFeed>();
  #plotFeed = $state.raw<PlotFeed>();
  #values = $state.raw<ValuesAt>();
  /** The class the State table shows, whose values the run reads. */
  #valuesOf: ElementTarget | null = null;
  #progress: TimeRange | null = null;
  #clockBusy: boolean | undefined;
  recorded = $state(false);
  #fields: readonly SampledField[] | null = null;
  #drawNetwork = false;
  #drawPlot = true;
  #frozen = false;

  get selection(): PlotSelection {
    return { x: this.axes.x?.key ?? null, y: this.axes.y?.key ?? null, color: this.colorQuantity?.key ?? null };
  }
  /** Whether the time shown is moving with a run still recording. */
  get following() { return this.live && this.busy; }
  get playing() { return this.following || this.playhead.playing; }
  /** What the network draws of the run; the session owns them. */
  get sources(): Source[] { return [...this.#network?.sources ?? [], ...this.#switching ? [this.#switching] : []]; }
  get networkReady() { return this.#network?.ready ?? false; }
  /** The outputs the network has installed, which its scene reads. */
  get outputs(): readonly RecordedOutput[] { return this.#network?.outputs ?? []; }
  /** What the State table shows of the run: what it records of the class shown, at the time shown, once read. */
  get values(): RunValues | null { return this.#values?.current ?? null; }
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

  /** Runs `study` of `document` from `state`, or from what the case itself holds, recording what the views read of it (`wanted`). */
  constructor(client: Solver, readonly document: CaseDocument, caseFile: string, readonly state: StateFile | null, study: Study, wanted: readonly WantedOutput[], carried: RunPreferences, policy: ResultPolicy,
    selection?: PlotSelection, private present?: (run: RunSession) => void, schemaChanged?: () => void, submitted?: () => void) {
    // The study as it is now: later settings never change what runs.
    this.study = study = $state.snapshot(study);
    this.solverDownload = studyDownload(study, { case: caseFile, state: state?.reference });
    // Compiled now, so a case GridKit cannot take fails the run, not the click that asked for it.
    const compiled = (async () => {
      if (document.models !== client.models) throw new Error('This case belongs to a different solver connection.');
      return compile(document, wanted);
    })();
    const { tmax, events = [] } = structuredClone(study);
    const branches = new Map(document.rows('devices').filter(switchable).map(row => [String(row.value.id), row.ref.id]));
    this.timeline = [0, tmax];
    this.events = events;
    this.basis = carried.basis;
    this.playhead = new Playhead(() => this.#values?.moved());
    this.playhead.speed = carried.speed;
    this.playhead.follow();
    this.#observer.start(async signal => {
      const [{ channels, file }, values, named] = await Promise.all([compiled, state?.values() ?? null,
        state && state.name().then(name => ({ name, open: state.open }))]);
      signal.throwIfAborted();
      const run = this.#execution = client.start(solverFile(study, { case: file.name, state: named?.name }), named ? [file, named] : [file]);
      this.channels = channels;
      submitted?.();
      void run.artifacts.then(artifacts => { if (!signal.aborted) this.artifacts = artifacts; }, () => {});
      const report = (cause: unknown) => {
        if (this.#frozen) return;
        this.#viewerError = errorMessage(cause);
        this.#advance();
      };
      // One worker reads the run's results for everything shown of it; the State table reads them without the views.
      const results = this.#results = new RunResults(run.results(), policy.packetBytes, { baseHz: document.info.params.freq_base, events: events.map(event => event.time) });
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
        this.#network = new NetworkFeed(document, recording);
        this.#plotFeed = new PlotFeed({ ...recording, timeline: this.timeline });
        this.#plotFeed.configure(this.#monitor);
        if (this.#fields) this.#network.want(this.#fields);
        this.#switching ??= switching(branches, events,
          new Set([...branches].filter(([id]) => values?.devices[id]?.in_service === false).map(([, ref]) => ref)));
        if (this.recorded) {
          this.#network.start(this.channels ?? [], this.reference);
          this.#plotFeed.start(this.#plotQuantities);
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
        if (update.progress) this.#progress = update.progress.range;
        if (this.recorded || !update.progress?.rows) { this.#advance(); continue; }
        this.recorded = true;
        this.#plotQuantities = quantitiesOf(derivedChannels(channels));
        const voltage = this.quantities.find(quantity => quantity.output === 'Vm' && quantity.channels[0]?.element.collection === 'buses');
        const restore = (key?: string | null) => this.quantities.find(q => q.key === key);
        const x = restore(selection?.x) ?? null;
        const y = selection?.y === null && x ? null : restore(selection?.y) ?? voltage ?? this.quantities[0] ?? null;
        this.axes = this.#resolveAxes({ x, y }) ?? { x: null, y };
        const color = restore(selection?.color);
        this.colorQuantity = color && this.canColor(color) ? color : null;
        this.#measurable();
        this.#network?.start(this.channels ?? [], this.reference);
        this.#plotFeed?.start(this.#plotQuantities);
        this.#values?.show(this.#valuesOf, this.channels ?? []);
        this.#showPlot();
        this.#advance();
      }
    }, cause => {
      this.#solverError = errorMessage(cause); this.failed = true; this.busy = false; this.playhead.pause();
      if (cause instanceof SolverError && cause.code === 'schema_changed') { schemaChanged?.(); return; }
      // Stop a run this page lost, so it does not hold the solver.
      void this.#cancelExecution().catch(() => {});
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
    const network = this.#drawNetwork, plot = this.#drawPlot;
    const ready = (!network || (this.#fields !== null && this.#network?.ready)) && (!plot || (this.coordinates?.ready ?? this.#plotFeed?.ready));
    if (!ready && !this.#viewerError && !this.openingError) return;
    const [start, reported] = this.#progress;
    const end = Math.min(reported, network ? this.#network?.through ?? Infinity : Infinity, plot ? (this.coordinates ? this.coordinates.through : this.#plotFeed?.through) ?? Infinity : Infinity);
    const moved = this.range[0] !== start || this.range[1] !== end;
    if (moved) this.range = [start, end];
    if (moved || this.#clockBusy !== this.busy) {
      this.#clockBusy = this.busy;
      this.playhead.extent(this.range, this.busy);
    }
    if (ready && !this.openingResults && !this.openingError && this.present && (!this.#valuesOf || this.#values?.ready)) {
      const present = this.present;
      this.present = undefined;
      present(this);
    }
  }

  /** The solver retains only its newest run. Keep the displayed tiles and clock, and end reads of the previous run. */
  freeze() {
    if (this.#frozen) return;
    this.#frozen = true;
    this.live = false;
    this.playhead.pause();
    this.#values?.close();
    this.coordinates?.stop();
    this.#results?.close();
  }

  /** Installs the sampled fields the network's scene reads. */
  sample(fields: readonly SampledField[]) {
    if (this.#fields === fields) return;
    this.#fields = fields;
    this.#network?.want(fields);
    this.#advance();
  }
  /** Reads what the run records of `target` at the time shown, for the State table; null reads nothing. */
  showValues(target: ElementTarget | null) {
    if (this.#frozen || this.#valuesOf === target) return;
    this.#valuesOf = target;
    if (this.recorded) this.#values?.show(target, this.channels ?? []);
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
    const added = this.#plotQuantities.filter(q => derivedOutput(q.output)).flatMap(q => q.channels);
    this.channels = [...this.channels!, ...added];
    this.derivation = 'ready';
    this.#network?.add(added);
    this.#values?.show(this.#valuesOf, this.channels);
  }

  configureMonitor(monitor: MonitorOptions) {
    const previous = this.#monitor;
    this.#monitor = monitor;
    this.#plotFeed?.configure(monitor);
    if (this.#frozen) return;
    if (this.colorQuantity && (previous.colorBy !== monitor.colorBy || !this.canColor(this.colorQuantity))) { this.selectColor(null); return; }
    if (!this.axes.x && !this.colorQuantity && ((previous.fill === 'band') !== (monitor.fill === 'band') || previous.groupBy !== monitor.groupBy ||
      timeOnX(previous.colorBy) !== timeOnX(monitor.colorBy) || (timeOnX(monitor.colorBy) && previous.interpolation !== monitor.interpolation))) this.#showPlot();
  }

  #showPlot() {
    const { x, y } = this.axes;
    if (!this.#plotFeed || !this.#results) return;
    this.coordinates?.close();
    this.coordinates = undefined;
    if (x || this.colorQuantity) {
      this.#plotFeed.suspend();
      this.coordinates = new Coordinates(x, y, this.#results, this.basis, this.reference, () => this.playhead.time,
        () => this.#advance(), cause => { this.openingError = errorMessage(cause); this.#advance(); }, this.colorQuantity);
    } else if (y) this.#plotFeed.show(y, this.basis, this.reference, this.#monitor.fill === 'band' ? this.#monitor.groupBy : undefined);
  }

  get supportsSignalColor() { return !!this.axes.x || this.#monitor.fill === 'none' && this.#monitor.interpolation === 'linear'; }

  canColor(quantity: Quantity) {
    const { x, y } = this.axes;
    return this.supportsSignalColor && canColorChannels(x, y, quantity);
  }
  selectColor(quantity: Quantity | null) {
    if (this.#frozen || this.colorQuantity === quantity || quantity && (!this.quantities.includes(quantity) || !this.canColor(quantity))) return;
    this.colorQuantity = quantity;
    this.#showPlot();
  }

  #resolveAxes(change: Partial<Axes>): Axes | null {
    const next = { ...this.axes, ...change };
    if (!next.x && !next.y) {
      // Moving Time onto the signal axis swaps the existing signal onto the other axis.
      if ('x' in change && !('y' in change)) next.y = this.axes.x;
      if ('y' in change && !('x' in change)) next.x = this.axes.y;
    }
    if (!next.x && !next.y || Object.values(change).some(q => q && !this.quantities.includes(q))) return null;
    return next.x && next.y && !overlap(next.x, next.y) ? null : next;
  }

  canMap(change: Partial<Axes>) { return !!this.#resolveAxes(change); }

  selectAxes(change: Partial<Axes>) {
    if (this.#frozen) return;
    const next = this.#resolveAxes(change);
    if (!next || next.x === this.axes.x && next.y === this.axes.y) return;
    this.axes = next;
    if (this.colorQuantity && !this.canColor(this.colorQuantity)) this.colorQuantity = null;
    this.#measurable();
    this.#showPlot();
  }
  /** Keeps a basis the quantity has: an angle's or a deviation's percent reads as its change. */
  #measurable() {
    const y = this.axes.y;
    if (!y) this.basis = 'value';
    else if (this.basis === 'percent' && !percentable(y.output, y.unit)) this.basis = 'change';
  }

  /**
   * Shows `basis` from `reference`, in the plot and the network; the values refit, the times stay. The network reads either from
   * what it recorded: a new basis through what its scene then reads, a new reference as each element's value there. A reference
   * is a time the run has recorded, so what it reads there never changes.
   */
  measure(basis = this.basis, reference = this.reference) {
    const moved = reference !== this.reference;
    if (basis === this.basis && !moved) return;
    this.basis = basis; this.reference = reference;
    if (moved) this.#network?.measureFrom(reference);
    this.#showPlot();
  }

  viewport(viewport: PlotViewport) { this.#plotFeed?.viewport(viewport); }
  fit() { if (this.coordinates) this.coordinates.fitRequest++; else this.#plotFeed?.fit(); }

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
    this.coordinates?.close(); this.coordinates = undefined;
    this.#network?.close();
    this.#network = undefined;
    this.#plotFeed?.close();
    this.#plotFeed = undefined;
    void this.#folder?.close();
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
  }

  /** Asks the solver to stop, and waits for its answer. */
  async stop() {
    if (!this.busy) return;
    if (!this.#execution) { this.#observer.stop(); this.busy = false; return; }
    await this.#cancelExecution();
  }
}
