import {
  studyFormat, inputOf, withInputs, type ElementTarget, type Solver, type SolverFile, type TimeRange, type WantedOutput,
} from 'solver';
import { basename } from 'library';
import type { Data, Source } from 'latkit';
import type { SelectedSolver } from '../solvers.svelte.js';
import type { StudyInput } from '../study/inputs.js';
import { studyDownload } from '../study/files.js';
import type { Basis } from '../domain/measure.js';
import type { Download } from '../downloads.js';
import type { Quantity } from './channels.js';
import { switching } from './branches.js';
import { compilation, runFiles, type ReadFile } from '../study/compile.js';
import { caseFile, type OpenCase } from '../case/open.svelte.js';
import type { RecordedOutput, SampledField } from './sampled.js';
import { PlotCamera, type PlotChoice } from '../plot/plot-feed.svelte.js';
import { defaultMonitorOptions, type MonitorOptions, type PlotData, type PlotViewport } from '../plot/plot.js';
import { openRecordingFolder, type RecordingFolder } from '../results/recording.js';
import type { ResultPolicy } from '../results/result-policy.js';
import type { DerivedContext } from '../domain/derived.js';
import { Playhead } from './playhead.svelte.js';
import { Trace, type TraceSelection } from '../plot/trace.svelte.js';
import { Comparisons } from './comparison.svelte.js';
import { Execution } from './execution.svelte.js';

/** The state a run starts from: its file, which the solver is given, and its values, which the views read. */
export interface InitialState { readonly file: StudyInput<'state'>; readonly offline: readonly string[] }
/** What one run's viewer carries into the next, so runs compare as they replace each other. */
export interface RunPreferences { readonly basis: Basis; readonly speed: number; readonly selection?: TraceSelection | undefined }
/** A run of the open case's `study`, from `initial` or what the case itself holds, recording what the views read of it (`wanted`). */
export interface RunRequest {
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

async function prepare(client: Solver, { opened, wanted, study, casePath, initial, partition, readInput }: RunRequest) {
  const { name, ...recording } = await opened.ask('compile', compilation(opened, client, wanted));
  const inputs = await studyFormat.prepare(
    inputOf(study, 'case') === undefined ? withInputs(study, { case: basename(casePath) }) : study,
    runFiles(casePath, caseFile(opened, name), initial?.file ?? null, partition ?? null, readInput));
  return { ...recording, ...inputs };
}
export type Prepared = Awaited<ReturnType<typeof prepare>>;

/** A submission owns all of its executions. Playback, trace selection and camera are shared. */
export class RunSession {
  readonly executions: readonly Execution[];
  readonly policy: ResultPolicy;
  readonly context: DerivedContext;
  readonly opened: OpenCase;
  readonly caseName: string;
  readonly study: SolverFile;
  readonly state: StudyInput<'state'> | null;
  readonly partition: StudyInput<'partition'> | null;
  readonly solverDownload: Download;
  readonly events: readonly { time: number; label: string }[];
  readonly playhead = new Playhead(() => this.reference.values?.moved());
  readonly trace: Trace;
  readonly #camera: PlotCamera;
  #choice: PlotChoice | undefined;
  readonly #submitted: TimeRange | undefined;
  readonly #offline: readonly string[];
  #switching: Data | undefined;
  #folder: Promise<RecordingFolder> | undefined;
  #monitor = $state.raw(defaultMonitorOptions);
  #fields: readonly SampledField[] | null = null;
  #valuesOf: ElementTarget | null = null;
  #valueRows: readonly string[] | null = null;
  #drawNetwork = false;
  #drawPlot = true;
  #clockBusy: boolean | undefined;
  #accepted = false;
  #presented = false;
  #restored = false;
  readonly comparison = new Comparisons(this);
  frozen = $state(false);
  reference = $state.raw<Execution>()!;
  range = $state.raw<TimeRange>([0, 0]);
  live = $state(true);
  readonly quantities = $derived.by(() => {
    const all = new Map<string, Quantity>();
    for (const execution of this.executions) for (const q of execution.quantities)
      if (!all.has(q.key)) all.set(q.key, q);
    return [...all.values()];
  });

  constructor(targets: readonly SelectedSolver[], request: RunRequest, private carried: RunPreferences, policy: ResultPolicy,
    private hooks: { submitted?(): void; present?(run: RunSession): void } = {}) {
    this.opened = request.opened;
    this.caseName = basename(request.casePath);
    this.state = request.initial?.file ?? null;
    this.#offline = request.initial?.offline ?? [];
    this.partition = request.partition ?? null;
    const study = this.study = $state.snapshot(request.study);
    this.solverDownload = studyDownload(study, request.casePath, this.state, this.partition);
    const events = studyFormat.events(study), duration = studyFormat.duration(study);
    if (duration !== undefined) this.#submitted = [0, duration];
    this.events = events.flatMap(({ label, time }) => label && time !== undefined ? [{ time, label }] : []);
    this.context = { baseHz: this.opened.document.details.baseHz, events: events.flatMap(e => e.time === undefined ? [] : [e.time]) };
    this.#camera = new PlotCamera({ timeline: () => this.timeline, time: () => this.playhead.time });
    this.trace = new Trace(carried.basis, { quantities: () => this.quantities, frozen: () => this.frozen, changed: moved => {
      if (moved) for (const execution of this.executions) execution.feed?.measureFrom(this.trace.reference);
      this.#showPlot();
    } });
    this.playhead.speed = carried.speed;
    // Reserve space for a comparison recording per candidate, with one budget for the study.
    this.policy = { ...policy, pendingBytes: Math.max(1, Math.floor(policy.pendingBytes / (2 * targets.length - 1))) };
    const inputs = new Map<string, Promise<Prepared>>();
    const inputsFor = (client: Solver) => {
      let prepared = inputs.get(client.revision);
      if (!prepared) inputs.set(client.revision, prepared = prepare(client, { ...request, study }));
      return prepared;
    };
    this.executions = targets.map((target, index) => new Execution(this, target, index, inputsFor));
    this.reference = this.executions[0]!;
    this.playhead.follow();
  }

  /** One storage lifetime and one memory limit, with a directory for each recording. */
  recordings() {
    return this.#folder ??= openRecordingFolder().catch(cause => { this.#folder = undefined; throw cause; });
  }

  get multiple() { return this.executions.length > 1; }
  get busy() { return this.executions.some(e => e.busy); }
  get recorded() { return this.executions.some(e => e.recorded); }
  get failed() { return this.executions.every(e => e.status.state === 'failed'); }
  get cancelled() { return this.executions.every(e => e.status.state === 'cancelled'); }
  get error() { return this.executions.filter(e => e.error).map(e => this.multiple ? e.solver.name + ' — ' + e.error : e.error).join('\n'); }
  get openingError() { return this.executions.every(e => e.openingError) ? this.error : ''; }
  get openingResults() { return !this.plot && this.executions.some(e => e.opening); }
  get timeline(): TimeRange {
    return this.#submitted ?? [this.range[0], Math.max(this.range[1], ...this.executions.map(e => e.status.progress?.range[1] ?? 0))];
  }
  get following() { return this.live && this.busy; }
  get playing() { return this.following || this.playhead.playing; }
  get sources(): Source[] { return [...this.reference.feed?.sources ?? [], ...this.#switching ? [this.#switching] : []]; }
  get networkReady() { return !!this.reference.feed?.ready; }
  /** A slow or shorter recording cannot supply a sample at the faster solver's playhead. */
  readonly covered = $derived.by(() => {
    if (!this.multiple) return true;
    const range = this.reference.status.progress?.range;
    return !!range && this.playhead.time >= range[0] && this.playhead.time <= range[1];
  });
  get outputs(): readonly RecordedOutput[] { return this.covered ? this.reference.feed?.outputs ?? [] : []; }
  get values() { return this.covered ? this.reference.values?.current ?? null : null; }
  get plotPending() { return !this.frozen && (!this.multiple || !this.plot) && this.executions.some(e => e.plot && !e.plot.ready && !e.openingError); }
  get displayedPlot() {
    switch (this.comparison.mode) {
      case 'values': return this.plot;
      case 'error': return this.comparison.plot;
      case 'validation': return undefined;
    }
  }
  /** Keep the same solver order for interaction and export, even when views open out of order. */
  get plotViews() {
    // The network reads the same recording as the reference plot.
    const views = [...this.playhead.views].filter(view => 'x' in view.camera);
    return this.displayedPlot?.subplots.flatMap(({ source }) => {
      const view = views.find(v => v.sources.includes(source));
      return view ? [view] : [];
    }) ?? [];
  }
  get plotOpening() { return this.#camera.opening; }
  plot = $state.raw<PlotData>();
  #refreshPlot() {
    const subplots = this.executions.flatMap(e => e.plot?.plot ? [e.plot.plot] : []);
    // Fit the new axes only once their first subplot is drawable. Fitting the previous scene would pin its bounds.
    const choice = this.#choice;
    if (!choice) return;
    const { x, y, color, basis, reference, canFillToZero } = choice;
    const drawn = subplots.filter(l => l.x?.key === x?.key && l.y?.key === y?.key && l.color?.key === color?.key &&
      l.basis === basis && l.reference === reference && !!l.groups === !!choice.band);
    if (!drawn.length) {
      if (!subplots.length) this.plot = undefined;
      return;
    }
    this.#camera.show(choice);
    const camera = this.#camera.camera!;
    const last = this.plot;
    if (last && last.camera === camera && last.subplots.length === drawn.length && drawn.every((l, i) => last.subplots[i] === l)) return;
    this.plot = { x, y, color, basis, reference, canFillToZero, baseHz: this.context.baseHz, camera, timeline: this.timeline, subplots: drawn };
  }

  accept() {
    if (this.#accepted) return;
    this.#accepted = true;
    this.hooks.submitted?.();
  }
  initialize(branches: Map<string, string>) {
    this.playhead.initialize();
    this.#switching ??= switching(branches, studyFormat.events(this.study), new Set(this.#offline.flatMap(id => branches.get(id) ?? [])));
  }

  install(execution: Execution) {
    if (!this.#restored) {
      this.#restored = true;
      this.trace.restore(this.carried.selection);
    }
    execution.feed?.start(execution.channels, execution.quantities, this.trace.reference);
    if (execution === this.reference) {
      if (this.#fields) execution.feed?.want(this.#fields);
      execution.values?.show(this.#valuesOf, execution.channels, this.#valueRows);
    }
    this.#showPlot();
  }

  setReference(execution: Execution) {
    if (this.frozen || !execution.recorded || execution === this.reference) return;
    this.reference.feed?.want([]);
    this.reference.values?.show(null, []);
    this.reference = execution;
    if (this.#fields) execution.feed?.want(this.#fields);
    execution.values?.show(this.#valuesOf, execution.channels, this.#valueRows);
    this.advance();
  }

  retryOpening() { for (const e of this.executions) if (e.openingError) e.retryOpening(); }
  draw(network: boolean, plot: boolean) {
    this.#drawNetwork = network;
    this.#drawPlot = plot;
    this.advance();
  }

  advance = () => {
    if (this.frozen || !this.recorded) return;
    // A slow reference keeps its place. A rejected one cannot supply Network, State or comparisons.
    if (!this.reference.busy && !this.reference.recorded) {
      const reference = this.executions.find(e => e.recorded);
      if (reference) { this.comparison.configure({ reference }); return; }
    }
    let ready = false, start = Infinity, end = -Infinity;
    for (const e of this.executions) {
      const progress = e.status.progress;
      if (!progress?.rows) continue;
      e.plot?.update();
      const network = this.#drawNetwork && e === this.reference, plot = this.#drawPlot;
      const drawable = (!network || (this.#fields !== null && e.feed?.ready)) && (!plot || e.plot?.ready);
      if (!drawable && !e.error) continue;
      const through = Math.min(network ? e.feed?.networkThrough ?? Infinity : Infinity,
        plot ? e.plot?.through ?? Infinity : Infinity);
      start = Math.min(start, progress.range[0]);
      end = Math.max(end, Number.isFinite(through) ? through : progress.range[1]);
      if (drawable && !e.opening && !e.openingError && (e !== this.reference || !this.#valuesOf || e.values?.ready)) ready = true;
    }
    this.#refreshPlot();
    if (Number.isFinite(end)) end = Math.max(end, this.range[1]);
    if (Number.isFinite(end) && (this.range[0] !== start || this.range[1] !== end || this.#clockBusy !== this.busy)) {
      this.range = [start, end];
      this.#clockBusy = this.busy;
      this.playhead.extent(this.range, this.busy);
    }
    if (ready && !this.#presented) { this.#presented = true; this.hooks.present?.(this); }
    if (!this.busy && this.trace.awaitingFrequency && this.derivation === 'idle' && !this.error) void this.computeDerivedSignals();
  };

  sample(fields: readonly SampledField[]) {
    if (this.#fields === fields) return;
    this.#fields = fields;
    this.reference.feed?.want(fields);
    this.advance();
  }
  showValues(target: ElementTarget | null, rows: readonly string[] | null = null) {
    if (this.frozen || (this.#valuesOf === target && this.#valueRows === rows)) return;
    this.#valueRows = rows;
    this.#valuesOf = target;
    if (this.reference.recorded) this.reference.values?.show(target, this.reference.channels, rows);
    this.advance();
  }

  get hasFrequencyInput() { return this.executions.some(e => e.angles.length); }
  get derivation() {
    if (this.executions.some(e => e.derivation === 'deriving')) return 'deriving';
    return this.hasFrequencyInput && this.executions.every(e => !e.angles.length || e.derivation === 'ready') ? 'ready' : 'idle';
  }
  async computeDerivedSignals() {
    if (this.busy || this.frozen || this.derivation !== 'idle') return;
    await Promise.all(this.executions.map(e => e.derive()));
    if (this.frozen || !this.executions.some(e => e.derivation === 'ready')) return;
    this.trace.resumeFrequency();
    this.reference.values?.show(this.#valuesOf, this.reference.channels, this.#valueRows);
    this.#showPlot();
  }

  configureMonitor(monitor: MonitorOptions) {
    const previous = this.#monitor;
    this.#monitor = monitor;
    this.#camera.configure(monitor);
    this.#refreshPlot();
    if (this.frozen) return;
    const color = this.trace.color;
    if (color && (previous.colorBy !== monitor.colorBy || !this.trace.canColor(color))) { this.trace.selectColor(null); return; }
    // Display and grouping can change which series the plot records. Styling only affects the scene.
    if (previous.display !== monitor.display || previous.groupBy !== monitor.groupBy) this.#showPlot();
  }

  #showPlot() {
    const choice = this.trace.choice(this.#monitor);
    if (this.multiple) this.comparison.refresh(choice?.band?.by);
    if (!choice) return;
    this.#choice = choice;
    for (const execution of this.executions) execution.show(choice);
    this.#refreshPlot();
  }

  viewport(viewport: PlotViewport, source?: Source) {
    // LatKit reports gestures only. Updating a sibling camera cannot echo a gesture.
    if (this.multiple && viewport.x) for (const view of this.plotViews) {
      if (source && view.sources.includes(source)) continue;
      view.camera = { x: [...viewport.x], y: viewport.y && [...viewport.y], follow: viewport.follow ?? null };
    }
    this.#camera.viewport(this.comparison.mode === 'error' ? { ...viewport, y: this.plotOpening.y } : viewport);
  }
  fit() { this.#camera.fit(); this.#refreshPlot(); }

  /** Follows the run as it records. */
  follow() {
    this.live = true;
    this.playhead.follow();
  }

  seek(time: number) {
    if (this.frozen || !Number.isFinite(time)) return;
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

  freeze() {
    if (this.frozen) return;
    this.frozen = true;
    this.live = false;
    this.playhead.pause();
    this.comparison.freeze();
    for (const e of this.executions) e.freeze();
  }
  async cancel() { await Promise.all(this.executions.map(e => e.cancel())); }
  close() {
    this.frozen = true;
    this.playhead.close();
    this.#switching?.destroy();
    const closed = [this.comparison.close(), ...this.executions.map(e => e.close())];
    const folder = this.#folder;
    void Promise.allSettled(closed).then(async () => (await folder)?.close())
      .catch(cause => console.error('Could not release the recordings.', cause));
  }
}
