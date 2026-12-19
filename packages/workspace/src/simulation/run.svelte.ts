import { equal, studyFormat, type Channel, type ElementTarget, type SolverFile } from 'formats';
import type { TimeRange } from 'solver';
import { basename } from 'library';
import type { Data, Source } from 'latkit';
import type { StudyInput } from '../study/inputs.js';
import { studyDownload } from '../study/files.js';
import type { Basis } from '../domain/measure.js';
import type { Download } from '../downloads.js';
import { tableOf } from '../domain/data.js';
import { fieldOf, measureOf } from '../domain/measure.js';
import { derivedOutput, recordedField } from '../domain/derived.js';
import { originOf } from '../domain/signals.js';
import { ValuesAt, type TableReader } from '../results/values.svelte.js';
import type { Quantity } from './channels.js';
import { switching } from './branches.js';
import type { RunRequest } from '../study/prepare.js';
import type { OpenCase } from '../case/open.svelte.js';
import type { BoundOutput, SampledField } from './sampled.js';
import { PlotCamera, type PlotChoice } from '../plot/plot-feed.svelte.js';
import { defaultMonitorOptions, type MonitorOptions, type PlotData, type PlotViewport } from '../plot/plot.js';
import { StudyTiles } from './tiles.svelte.js';
import type { ResultPolicy } from '../results/result-policy.js';
import type { DerivedContext } from '../domain/derived.js';
import { Playhead } from './playhead.svelte.js';
import { Trace, type TraceSelection } from '../plot/trace.svelte.js';
import { Comparisons, signalFields } from './comparison.svelte.js';
import type { SolverTarget } from '../solvers.svelte.js';
import { Execution } from './execution.svelte.js';

export interface RunPreferences {
  readonly basis: Basis;
  readonly speed: number;
  readonly selection?: TraceSelection | undefined;
  readonly reference?: string | undefined;
}

type SourceOfRun = Execution | Comparisons['active'][number];
interface BoundField {
  source: SourceOfRun;
  name: string;
  field: SampledField;
}

/** The views of one study share a clock, a reference solver and a set of recordings. */
export class RunSession {
  readonly tiles: StudyTiles;
  executions = $state.raw<readonly Execution[]>([]);
  #next = 0;
  readonly solverNames = $derived.by(() => new Map(this.executions.map(({ solver }) => [solver.address, solver.name])));
  readonly policy: ResultPolicy;
  readonly context: DerivedContext;
  readonly opened: OpenCase;
  readonly caseName: string;
  readonly study: SolverFile;
  readonly state: StudyInput<'state'> | null;
  readonly partition: StudyInput<'partition'> | null;
  readonly solverDownload: Download;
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
  #fields: readonly SampledField[] | null = null;
  #bindings = $state.raw<readonly BoundField[]>([]);
  #tableFields: readonly string[] = [];
  readonly signals = $derived.by(() => signalFields(this.executions, this.comparison.anchor));
  #valuesOf: ElementTarget | null = null;
  #valueRows: readonly string[] | null = null;
  #drawNetwork = false;
  #drawPlot = true;
  #clockBusy: boolean | undefined;
  #needsFrequency = false;
  #autoDerived = false;
  #restored = false;
  readonly comparison = new Comparisons(this);
  closed = false;
  #reference = $state<string>();
  readonly reference = $derived.by(() => this.executions.find(e => e.solver.address === this.#reference) ?? this.executions[0]!);
  range = $state.raw<TimeRange>([0, 0]);
  live = $state(true);
  readonly quantities = $derived.by(() => {
    const all = new Map<string, Quantity>();
    for (const execution of this.executions) for (const q of execution.quantities)
      if (!all.has(q.key)) all.set(q.key, q);
    return [...all.values()];
  });

  constructor(targets: readonly SolverTarget[], request: RunRequest, private carried: RunPreferences, policy: ResultPolicy,
    /** Starts a worker that reads a run's results. */
    readonly resultsWorker: () => Worker) {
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
    this.trace = new Trace(carried.basis, { quantities: () => this.quantities, changed: moved => {
      if (moved) for (const execution of [...this.executions, ...this.comparison.active]) execution.feed?.measureFrom(this.trace.reference);
      this.#showPlot();
    } });
    this.playhead.speed = carried.speed;
    this.policy = policy;
    this.#reference = targets.find(t => t.choice.address === carried.reference)?.choice.address;
    this.tiles = new StudyTiles(this, targets.length);
    this.executions = targets.map(target => new Execution(this, target, this.#next++, request));
    this.playhead.follow();
  }

  matches(request: RunRequest) {
    return !this.closed && this.opened === request.opened && this.state === (request.initial?.file ?? null) &&
      this.partition === (request.partition ?? null) && equal(this.study, request.study);
  }

  get preferences(): RunPreferences {
    return { basis: this.trace.basis, speed: this.playhead.speed, reference: this.reference.solver.address,
      selection: this.#restored ? this.trace.selection : this.carried.selection };
  }

  submit(target: SolverTarget, request: RunRequest) {
    const old = this.executions.find(e => e.solver.address === target.choice.address);
    if (old?.busy) return false;
    const next = new Execution(this, target, this.#next++, request);
    this.executions = old ? this.executions.map(e => e === old ? next : e) : [...this.executions, next];
    this.#autoDerived = false;
    if (old) {
      old.stop();
      this.playhead.afterSwap(this.playhead, () => old.close());
      this.range = [0, 0];
      this.#clockBusy = undefined;
      if (this.recorded) this.trace.restore(this.trace.selection);
      else {
        this.carried = this.preferences;
        this.#restored = false;
        this.trace.restore(undefined);
        this.playhead.extent(this.range, true);
        this.follow();
      }
    }
    this.#showPlot();
    this.advance();
    return true;
  }

  get multiple() { return this.executions.length > 1; }
  get busy() { return this.executions.some(e => e.busy); }
  get recorded() { return this.executions.some(e => e.recorded); }
  get failed() { return this.executions.every(e => e.status.state === 'failed'); }
  get cancelled() { return this.executions.every(e => e.status.state === 'cancelled'); }
  get error() {
    return this.executions.filter(e => e.error).map(e => this.multiple ? e.solver.name + ' — ' + e.error : e.error).join('\n');
  }
  get openingError() {
    return this.executions.every(e => e.openingError) ? this.error : '';
  }
  get openingResults() { return !this.plot && this.executions.some(e => e.opening); }
  get timeline(): TimeRange {
    return this.#submitted ?? [this.range[0], Math.max(this.range[1], ...this.executions.map(e => e.status.progress?.range[1] ?? 0))];
  }
  get following() { return this.live && this.busy; }
  get playing() { return this.following || this.playhead.playing; }
  readonly networkSources = $derived([...new Set([this.reference, ...this.#bindings.map(b => b.source)])]);
  get sources(): Source[] {
    return [...this.networkSources.flatMap(source => source.feed?.sources ?? []), ...this.#switching ? [this.#switching] : []];
  }
  get networkReady() { return this.networkSources.some(s => s.range && s.feed?.ready); }
  /** Whether the network has frames still to come: the reference runs or has recorded, and its recording has not failed to open. */
  get networkPending() {
    const { busy, recorded, openingError } = this.reference;
    return !this.networkReady && !openingError && (busy || recorded);
  }
  covers(source: SourceOfRun) {
    const range = source.range;
    return !!range && this.playhead.time >= range[0] && this.playhead.time <= range[1];
  }
  #installed: readonly BoundOutput[] = [];
  readonly outputs = $derived.by(() => {
    const outputs = new Map<string, BoundOutput>();
    for (const { source, name, field } of this.#bindings) {
      const table = tableOf(field), output = measureOf(field.field).output;
      const feed = source.feed;
      if (!feed || !source.covered || (feed.networkThrough < source.range![1] && this.playhead.time > feed.networkThrough)) continue;
      if (table && feed.outputs.some(o => o.table === table && o.output === recordedField(output))) {
        const key = recordedField(name);
        outputs.set(table + ':' + key, { table, name: key, data: source.data, output: key === name ? output : recordedField(output) });
      }
    }
    // Changing the time basis reads the same installed fields. Keep the LatKit scene in that case.
    const next = [...outputs.values()];
    if (next.length !== this.#installed.length || next.some(({ table, name, output, data }, i) => {
      const previous = this.#installed[i]!;
      return table !== previous.table || name !== previous.name || output !== previous.output || data !== previous.data;
    })) this.#installed = next;
    return this.#installed;
  });
  get values() { return this.table.current; }
  get plotPending() { return !this.closed && (!this.multiple || !this.plot) && this.executions.some(e => e.recorded && e.plot && !e.plot.ready && !e.openingError); }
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
    if (!this.recorded || this.comparison.mode !== 'values') { this.plot = undefined; return; }
    const subplots = this.executions.flatMap(e => e.plot?.plot ? [e.plot.plot] : []);
    // Fit the new axes only once their first subplot is drawable. Fitting the previous scene would pin its bounds.
    const choice = this.#choice;
    if (!choice) { this.plot = undefined; return; }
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

  initialize(branches: Map<string, string>) {
    this.playhead.initialize();
    this.#switching ??= switching(branches, studyFormat.events(this.study), new Set(this.#offline.flatMap(id => branches.get(id) ?? [])));
  }

  install(execution: Execution) {
    if (!this.#restored) {
      this.#restored = true;
      this.trace.restore(this.carried.selection);
    } else {
      const { x, y } = this.trace.axes;
      if ([x, y, this.trace.color].some(q => q && !this.quantities.includes(q))) this.trace.restore(this.trace.selection);
    }
    execution.feed?.start(execution.channels, execution.quantities, this.trace.reference);
    this.#showPlot();
  }

  setReference(execution: Execution) {
    if (this.closed || !execution.recorded || !this.executions.includes(execution)) return;
    this.#reference = execution.solver.address;
  }

  retryOpening() { for (const e of this.executions) if (e.openingError) e.retryOpening(); }
  draw(network: boolean, plot: boolean) {
    this.#drawNetwork = network;
    this.#drawPlot = plot;
    this.advance();
  }

  advance = () => {
    if (this.closed || !this.recorded) return;
    // Only an initial submission with no recording can need another reference.
    if (!this.#reference && !this.reference.busy && !this.reference.recorded) {
      const reference = this.executions.find(e => e.recorded);
      if (reference) { this.comparison.configure({ reference }); return; }
    }
    for (const pair of this.comparison.active) pair.plot?.update();
    let start = Infinity, end = -Infinity;
    for (const e of this.executions) {
      const progress = e.status.progress;
      if (!progress?.rows) continue;
      e.plot?.update();
      const network = this.#drawNetwork && this.networkSources.includes(e), plot = this.#drawPlot && this.comparison.mode === 'values';
      const drawable = (!network || (this.#fields !== null && e.feed?.ready)) && (!plot || e.plot?.ready);
      if (!drawable && !e.error) continue;
      const through = Math.min(network ? e.feed?.networkThrough ?? Infinity : Infinity,
        plot ? e.plot?.through ?? Infinity : Infinity);
      start = Math.min(start, progress.range[0]);
      end = Math.max(end, Number.isFinite(through) ? through : progress.range[1]);
    }
    this.#refreshPlot();
    // Recorded samples may be ahead of solver progress when a view is hidden.
    if (Number.isFinite(end)) end = Math.max(end, this.range[1]);
    if (Number.isFinite(end) && (this.range[0] !== start || this.range[1] !== end || this.#clockBusy !== this.busy)) {
      this.range = [start, end];
      this.#clockBusy = this.busy;
      this.playhead.extent(this.range, this.busy);
    }
    if (!this.busy && !this.#autoDerived && this.derivation === 'idle' && this.hasFrequencyInput &&
        (this.trace.awaitingFrequency || this.#needsFrequency || this.executions.some(e => e.derivation === 'ready'))) {
      this.#autoDerived = true;
      void this.computeDerivedSignals();
    }
  };

  sample(fields: readonly SampledField[]) {
    if (this.closed || this.#fields === fields) return;
    this.#fields = fields;
    this.bindSources();
    this.advance();
  }

  showValues(target: ElementTarget | null, rows: readonly string[] | null = null, fields: readonly string[] = []) {
    if (this.closed) return;
    const same = fields.length === this.#tableFields.length && fields.every((name, i) => this.#tableFields[i] === name);
    if (target === this.#valuesOf && same) {
      if (rows === this.#valueRows) return;
      this.#valueRows = rows;
      this.table.window(rows);
      return;
    }
    this.#valueRows = rows;
    this.#valuesOf = target;
    this.#tableFields = fields;
    this.bindSources();
    this.advance();
  }

  /** Route each requested field to one clock. Only a map or table explicitly naming a pair keeps it alive. */
  bindSources() {
    if (this.closed) return;
    const fields = [...this.#fields ?? []];
    const mapCount = fields.length;
    if (this.#valuesOf) for (const field of this.#tableFields) fields.push({ ...this.#valuesOf, field });
    const reads = fields.map(field => {
      const { output, basis } = measureOf(field.field);
      return { field, output, basis, origin: originOf(output) };
    });
    this.#needsFrequency = reads.some(({ origin, output }) => derivedOutput(origin?.output ?? output));
    this.comparison.refresh(reads.flatMap(r => r.origin ?? []), this.#choice?.band?.by);
    const network: BoundField[] = [];
    const columns = new Map<SourceOfRun, Channel[]>();
    if (this.#valuesOf && this.reference.recorded) columns.set(this.reference, []);
    reads.forEach(({ field, output: name, basis, origin }, index) => {
      const pair = origin?.kind === 'error' ? this.comparison.resolve(origin) : undefined;
      const source = !origin ? this.reference : origin.kind === 'solver'
        ? this.executions.find(e => e.solver.address === origin.solver && e.quantities.some(q => q.output === origin.output &&
          q.unit === origin.unit && q.channels[0]?.element.collection === origin.collection)) : pair;
      if (!source || (index < mapCount && !source.feed) || (pair && !pair.feed)) return;
      const quantity = origin?.kind === 'error' && pair?.channels.length ? pair.project(origin.measure) : null;
      const output = quantity?.output ?? origin?.output ?? name;
      if (index < mapCount) {
        network.push({ source, name, field: { ...field, field: fieldOf({ output, basis }) } });
      } else {
        const selected = columns.get(source) ?? [];
        for (const channel of quantity?.channels ?? source.channels)
          if (channel.output === output && channel.element.collection === field.collection && channel.class === field.class)
            selected.push({ ...channel, output: name });
        columns.set(source, selected);
      }
    });
    if (this.#bindings.length !== network.length || network.some(({ source, name, field }, i) => {
      const before = this.#bindings[i]!;
      return before.source !== source || before.name !== name || before.field.collection !== field.collection ||
        before.field.class !== field.class || before.field.field !== field.field;
    })) this.#bindings = network;
    const selected = new Map<TableReader, readonly Channel[]>();
    for (const execution of this.executions) {
      if (this.#choice && this.comparison.mode === 'values') execution.show(this.#choice);
      else execution.plot?.clear();
    }
    this.#refreshPlot();
    for (const source of [...this.executions, ...this.comparison.active]) {
      source.feed?.want(network.filter(b => b.source === source).map(b => b.field));
      const channels = columns.get(source);
      if (!source.table || !channels) continue;
      selected.set(source.table, source !== this.reference ? channels
        : channels.length ? [...source.channels, ...channels] : source.channels);
    }
    this.table.show(this.#valuesOf, selected, this.#valueRows);
  }

  get hasFrequencyInput() { return this.executions.some(e => e.angles.length); }
  get derivation() {
    if (this.executions.some(e => e.derivation === 'deriving')) return 'deriving';
    return this.hasFrequencyInput && this.executions.every(e => !e.angles.length || e.derivation === 'ready') ? 'ready' : 'idle';
  }
  async computeDerivedSignals() {
    if (this.busy || this.closed || this.derivation !== 'idle') return;
    await Promise.all(this.executions.map(e => e.derive()));
    if (this.closed || !this.executions.some(e => e.derivation === 'ready')) return;
    this.trace.resumeFrequency();
    this.#showPlot();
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
    this.bindSources();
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

  async cancel() { await Promise.all(this.executions.map(e => e.cancel())); }
  close(next?: Playhead) {
    if (this.closed) return;
    this.closed = true;
    this.table.close();
    for (const execution of this.executions) execution.stop();
    const release = async () => {
      this.#switching?.destroy();
      try { await this.comparison.close(); }
      finally {
        await Promise.allSettled(this.executions.map(e => e.close()));
        await this.tiles.close();
      }
    };
    if (next) next.afterSwap(this.playhead, release);
    else void release().catch(cause => console.error('Could not release the recordings.', cause));
    this.playhead.close();
  }
}
