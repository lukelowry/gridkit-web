import { isTerminal, type Artifact, type Run, type Solver, type TimeRange } from '@gridkit/solver';
import type { CaseDocument, ElementRef, ElementTarget } from '@gridkit/library';
import { Data, load, type Source } from 'latkit';
import { percentable, type Basis, type Measure } from '../domain/measure.js';
import { errorMessage } from '../ui/errors.js';
import { renderSignal } from '../ui/latkit.js';
import { channelsOf, pinnedSeriesLimit, quantitiesOf, type Quantity } from './channels.js';
import { sameReference } from '../domain/entries.js';
import { BranchState, branchStateDataset } from './branches.js';
import { compile, solverFile, studyDownload, switchable, type Channel, type SimulationEvent, type StateFile, type Study, type WantedOutput } from '@gridkit/library/gridkit';
import type { RecordedOutput, SampledField } from './sampled.js';
import { PlotFeed } from './plot-feed.svelte.js';
import { defaultMonitorOptions, type MonitorOptions, type PlotGroup, type PlotViewport } from './plot.js';
import type { ResultPolicy } from './result-policy.js';
import { Playhead } from './playhead.svelte.js';
import { NetworkFeed } from './network-feed.svelte.js';
import { openRecordingFolder, type RecordingFolder } from './recording.js';
import { Feed, RunResults } from './results.js';
import { ValuesAt, type RunValues } from './values.svelte.js';

/** What one run's viewer carries into the next, so runs compare as they replace each other. */
export interface RunPreferences { readonly basis: Basis; readonly band: number | null; readonly speed: number }
interface PlotSelection { readonly quantity?: string | undefined; readonly bus?: string | undefined; readonly mode: 'all' | 'focused'; readonly pinned: RunSession['pinned'] }

/**
 * One submitted run and everything shown of it: created as it starts and thrown away whole, so a late callback can only reach
 * an object nothing shows any more. It wires what owns each part: the `playhead` the time, the network feed what the network
 * draws, the plot feed what the plot draws, each a recording of the run in the session's folder, and its values what the State
 * table shows.
 */
export class RunSession {
  /** Submitted duration, independent of available results and editable settings. */
  readonly timeline: TimeRange;
  readonly settingsDownload: ReturnType<typeof studyDownload>;
  /** The submitted events, as the scrubber marks them. */
  readonly events: readonly SimulationEvent[];
  readonly playhead: Playhead;
  /** A failed run offers retry; result-reading errors preserve the completed run. */
  failed = $state(false);
  cancelled = $state(false);
  #solverError = $state('');
  #viewerError = $state('');
  get error() { return this.#solverError || this.#viewerError; }
  busy = $state(true);
  quantities = $state.raw<Quantity[]>([]);
  channels = $state.raw<readonly Channel[]>([]);
  /** What the run offers to download, once it has ended. */
  artifacts = $state.raw<readonly Artifact[]>([]);
  range = $state.raw<TimeRange>([0, 0]);
  /** Whether the time shown follows the run as it records. */
  live = $state(true);
  /** The quantity the plot shows; a bus quantity is the one the network reads too. */
  quantity = $state.raw<Quantity>();
  /** Whether the plot draws every series of its quantity, or only the selected and pinned elements'. */
  plotMode = $state<'all' | 'focused'>('all');
  /** Elements kept in the focused plot, each with the color it keeps while pinned. */
  pinned = $state.raw<readonly (ElementRef & { readonly label: string; readonly slot: number })[]>([]);
  #selected: ElementRef | null = null;
  /** What the plot and the network show of it. */
  basis = $state<Basis>('value');
  /** The time deviations are measured from, or the first sample without one. */
  reference = $state<number | null>(null);
  /** How far from no change a deviation's colors reach, or the output's own band without one. */
  band = $state<number | null>(null);
  #network = $state.raw<NetworkFeed>();
  #plotFeed = $state.raw<PlotFeed>();
  #values = $state.raw<ValuesAt>();
  /** The class the State table shows, whose values the run reads. */
  #valuesOf: ElementTarget | null = null;
  #busQuantity = $state.raw<Quantity>();
  /** What the network shows by default: the last bus quantity plotted. An angle has no percent. */
  readonly networkMeasure = $derived.by<Measure>(() => {
    const quantity = this.#busQuantity;
    return { output: quantity?.output ?? 'Vm', basis: this.basis === 'percent' && !percentable(quantity?.unit) ? 'change' : this.basis };
  });
  #progress: TimeRange | null = null;
  #clockBusy: boolean | undefined;
  recorded = $state(false);
  #fields: readonly SampledField[] | null = null;
  #drawNetwork = false;
  #drawPlot = true;
  #frozen = false;

  get selection(): PlotSelection {
    return { quantity: this.quantity?.key, bus: this.#busQuantity?.key, mode: this.plotMode, pinned: this.pinned };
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
  #branches: BranchState | undefined;
  #makeBranches: ((data: Data) => BranchState) | undefined;
  #switching: Data | undefined;
  #observer = new Feed();
  #viewer = new Feed();
  #monitor = defaultMonitorOptions;
  #groups = new WeakMap<Quantity, Map<MonitorOptions['groupBy'], PlotGroup[]>>();

  /** Runs `study` of `document` from `state`, or from what the case itself holds, recording what the views read of it (`wanted`). */
  constructor(client: Solver, readonly document: CaseDocument, caseFile: string, state: StateFile | null, study: Study, wanted: readonly WantedOutput[], carried: RunPreferences, policy: ResultPolicy,
    selection?: PlotSelection, private present?: (run: RunSession) => void) {
    // The study as it is now: later settings never change what runs.
    study = $state.snapshot(study);
    this.settingsDownload = studyDownload(study, { case: caseFile, state: state?.reference });
    // Compiled now, so a case GridKit cannot take fails the run, not the click that asked for it.
    const compiled = (async () => compile(document, wanted))();
    const { tmax, events = [] } = structuredClone(study);
    const branches = new Map(document.rows('devices').filter(switchable).map(row => [String(row.value.id), row.ref.id]));
    this.timeline = [0, tmax];
    this.events = events;
    this.basis = carried.basis; this.band = carried.band;
    this.playhead = new Playhead(time => { this.#branches?.seek(time); this.#values?.moved(); });
    this.playhead.speed = carried.speed;
    if (selection) { this.plotMode = selection.mode; this.pinned = selection.pinned; }
    this.#observer.start(async signal => {
      const [{ channels, file }, values, named] = await Promise.all([compiled, state?.values() ?? null,
        state && state.name().then(name => ({ name, open: state.open }))]);
      signal.throwIfAborted();
      const run = this.#execution = client.start(solverFile(study, { case: file.name, state: named?.name }), named ? [file, named] : [file]);
      void run.artifacts.then(artifacts => { if (!signal.aborted) this.artifacts = artifacts; }, () => {});
      const report = (cause: unknown) => {
        if (this.#frozen) return;
        this.#viewerError = errorMessage(cause);
        this.#advance();
      };
      // One worker reads the run's results for everything shown of it; the State table reads them without the views.
      const results = this.#results = new RunResults(run.results(), policy.packetBytes);
      const updated = () => this.#advance(), time = () => this.playhead.time;
      this.#values = new ValuesAt(results, time, updated, report);
      this.#viewer.start(async life => {
        await load({ signal: renderSignal(life) });
        const folder = await openRecordingFolder();
        if (life.aborted) { void folder.close(); life.throwIfAborted(); }
        this.#folder = folder;
        this.playhead.initialize();
        const recording = { results, folder, pendingBytes: policy.pendingBytes, updated, time, failed: report };
        this.#network = new NetworkFeed(document, recording);
        this.#plotFeed = new PlotFeed({ ...recording, timeline: this.timeline });
        this.#plotFeed.configure(this.#monitor);
        if (this.#fields) this.#network.want(this.#fields);
        this.#switching = new Data(branchStateDataset);
        const out = new Set([...branches].filter(([id]) => values?.devices[id]?.in_service === false).map(([, ref]) => ref));
        this.#makeBranches = data => new BranchState(data, branches, events, out);
        this.#branches = this.#makeBranches(this.#switching);
        this.#branches.seek(this.playhead.time);
        if (this.recorded) {
          this.#network.start(this.channels, this.reference);
          this.#showPlot();
        }
      }, report);
      for await (const update of run.updates(signal)) {
        signal.throwIfAborted();
        this.failed = update.state === 'failed';
        if (update.state === 'cancelled') this.cancelled = true;
        this.busy = !isTerminal(update.state);
        if (update.state === 'failed') this.#solverError = update.error.message;
        if (update.progress) this.#progress = update.progress.range;
        if (this.recorded || !update.progress?.rows) { this.#advance(); continue; }
        this.recorded = true;
        this.channels = channels;
        this.quantities = quantitiesOf(this.channels);
        const voltage = this.quantities.find(quantity => quantity.output === 'Vm' && quantity.channels[0]?.element.collection === 'buses');
        this.quantity = this.quantities.find(quantity => quantity.key === selection?.quantity) ?? voltage ?? this.quantities[0];
        this.#busQuantity = this.quantities.find(quantity => quantity.key === selection?.bus) ?? voltage;
        if (this.basis === 'percent' && !percentable(this.quantity?.unit)) this.basis = 'change';
        this.#network?.start(this.channels, this.reference);
        this.#values?.show(this.#valuesOf, channels);
        this.#showPlot();
        this.#advance();
      }
    }, cause => {
      this.#solverError = errorMessage(cause); this.failed = true; this.busy = false; this.playhead.pause();
      // Stop a run this page lost, so it does not hold the solver.
      void this.#cancelExecution().catch(() => {});
    });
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
    const ready = (!network || (this.#fields !== null && this.#network?.ready)) && (!plot || this.#plotFeed?.ready);
    if (!ready && !this.#viewerError) return;
    const [start, reported] = this.#progress;
    const end = Math.min(reported, network ? this.#network?.through ?? Infinity : Infinity, plot ? this.#plotFeed?.through ?? Infinity : Infinity);
    const moved = this.range[0] !== start || this.range[1] !== end;
    if (moved) this.range = [start, end];
    if (moved || this.#clockBusy !== this.busy) {
      this.#clockBusy = this.busy;
      this.playhead.extent(this.range, this.busy, this.live);
    }
    if (ready && this.present && (!this.#valuesOf || this.#values?.ready)) {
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
    this.#results?.close();
  }

  /**
   * What an export draws of the run without moving the live one: the reference as it is now, and switching of its own to seek.
   * The recordings draw as they are, since what they have written never changes.
   */
  capture() {
    const live = this.#network?.reference, version = live?.snapshot();
    const original = this.#switching;
    const data = this.#makeBranches && this.events.some(event => 'device' in event) ? new Data(branchStateDataset) : undefined;
    let branches: BranchState | undefined;
    try { if (data) branches = this.#makeBranches!(data); }
    catch (cause) { version?.destroy(); data?.destroy(); throw cause; }
    return {
      sources: (sources: readonly Source[]) => sources.map(source => source === live && version ? version : source === original && data ? data : source),
      seek: (at: number) => branches?.seek(at),
      close: () => { version?.destroy(); data?.destroy(); },
    };
  }

  /** Installs the sampled fields the network's scene reads. */
  sample(fields: readonly SampledField[]) {
    this.#fields = fields;
    this.#network?.want(fields);
    this.#advance();
  }
  /** Reads what the run records of `target` at the time shown, for the State table; null reads nothing. */
  showValues(target: ElementTarget | null) {
    if (this.#frozen) return;
    this.#valuesOf = target;
    this.#values?.show(target, this.channels);
    this.#advance();
  }

  focusPlot(selected: ElementRef | null) {
    if (sameReference(selected, this.#selected)) return;
    this.#selected = selected;
    if (this.plotMode === 'focused') this.#showPlot();
  }
  setPlotMode(mode: 'all' | 'focused') {
    if (mode === this.plotMode) return;
    this.plotMode = mode; this.#showPlot();
  }
  pinPlot(selected: ElementRef) {
    const channel = this.quantity && channelsOf(this.quantity, [selected])[0];
    if (!channel || this.pinned.length >= pinnedSeriesLimit || this.pinned.some(ref => sameReference(ref, selected))) return;
    this.pinned = [...this.pinned, { ...selected, label: `${channel.class ?? 'Bus'} ${channel.label}`, slot: this.#freeSlot() }];
    this.plotMode = 'focused'; this.#showPlot();
  }
  unpinPlot(selected: ElementRef) {
    this.pinned = this.pinned.filter(ref => !sameReference(ref, selected));
    if (this.plotMode === 'focused') this.#showPlot();
  }
  /** The first color no pinned element holds. */
  #freeSlot() {
    const taken = new Set(this.pinned.map(pin => pin.slot));
    let slot = 0;
    while (taken.has(slot)) slot++;
    return slot;
  }
  configureMonitor(monitor: MonitorOptions) {
    const previous = this.#monitor;
    this.#monitor = monitor;
    this.#plotFeed?.configure(monitor);
    if ((previous.fill === 'band') !== (monitor.fill === 'band') || previous.groupBy !== monitor.groupBy) this.#showPlot();
  }

  #grouped(quantity: Quantity): PlotGroup[] {
    const by = this.#monitor.groupBy;
    let cached = this.#groups.get(quantity);
    if (!cached) this.#groups.set(quantity, cached = new Map());
    const kept = cached.get(by);
    if (kept) return kept;
    const groups = new Map<string, { id: string; label: string; columns: string[] }>();
    for (const channel of quantity.channels) {
      const label = by === 'class' && channel.class ? channel.class : quantity.scope;
      let group = groups.get(label);
      if (!group) groups.set(label, group = { id: JSON.stringify([by, label]), label, columns: [] });
      group.columns.push(channel.column);
    }
    const result = [...groups.values()];
    cached.set(by, result);
    return result;
  }

  #showPlot() {
    const quantity = this.quantity;
    if (!quantity) return;
    if (this.plotMode === 'all') {
      this.#plotFeed?.show(quantity, this.basis, this.reference, undefined, this.#monitor.fill === 'band' ? this.#grouped(quantity) : undefined);
      return;
    }
    const channels = channelsOf(quantity, [...this.pinned, ...this.#selected ? [this.#selected] : []]);
    if (!channels.length) { this.#plotFeed?.clear(); return; }
    // A pinned element keeps its color while pinned, whatever is pinned or unpinned around it; the selection takes the first free.
    const free = this.#freeSlot(), series = channels.map(channel => this.pinned.find(pin => sameReference(pin, channel.element))?.slot ?? free);
    this.#plotFeed?.show({ ...quantity, channels }, this.basis, this.reference, series);
  }

  /** Plots `key`'s quantity; a bus quantity also becomes what the network shows. */
  select(key: string) {
    const quantity = this.quantities.find(quantity => quantity.key === key);
    if (!quantity || quantity === this.quantity) return;
    this.quantity = quantity;
    if (quantity.channels[0]?.element.collection === 'buses') this.#busQuantity = quantity;
    if (this.basis === 'percent' && !percentable(quantity.unit)) this.basis = 'change';
    this.band = null;
    this.#showPlot();
  }

  /**
   * Shows `basis` from `reference`, in the plot and the network; the values refit, the times stay. The network reads either from
   * what it recorded: a new basis through what its scene then reads, a new reference as each element's value there. A reference
   * is a time the run has recorded, so what it reads there never changes.
   */
  measure(basis = this.basis, reference = this.reference) {
    const moved = reference !== this.reference;
    if (basis === this.basis && !moved) return;
    if (basis !== this.basis) this.band = null;
    this.basis = basis; this.reference = reference;
    if (moved) this.#network?.measureFrom(reference);
    this.#showPlot();
  }

  viewport(viewport: PlotViewport) { this.#plotFeed?.viewport(viewport); }
  fit() { this.#plotFeed?.fit(); }

  /** Follows the run as it records. */
  follow() {
    this.live = true;
    if (this.busy) this.playhead.follow();
    else this.playhead.extent(this.range, false, true);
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

  /** Stops everything the session runs and releases what it holds, cancelling a run still going. */
  close() {
    this.#frozen = true;
    this.#observer.stop();
    this.#viewer.stop();
    this.playhead.close();
    if (this.busy) void this.#cancelExecution().catch(() => {});
    this.busy = false;
    this.#network?.close();
    this.#plotFeed?.clear();
    this.#switching?.destroy();
    this.#values?.close();
    this.#results?.close();
    void this.#folder?.close();
  }

  /** Asks the solver to stop, and waits for its answer. */
  async stop() {
    if (!this.busy) return;
    if (!this.#execution) { this.#observer.stop(); this.busy = false; return; }
    await this.#cancelExecution();
  }
}
