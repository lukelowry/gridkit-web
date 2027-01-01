import { fieldOf, monitorOf, referenced, targetOfTable, type SampledField } from 'case';
import { targetKey, type CaseDocument, type WantedOutput } from 'formats';
import type { Scene, View } from 'latkit';
import type { Look } from 'mapping';
import type { Appearance, Preferences } from 'preferences';
import { denseLines, type rendererFields } from 'renderer';
import { isRecorded, isStep, recordableOf, stepOutputs, type Grouping, type Quantity, type Reader, type Recordable, type RunSession } from 'run';
import type { TimeRange } from 'solver';
import { untrack } from 'svelte';
import { PlotCamera, type Viewport } from './camera.svelte.js';
import { coloringOf, valuesOf } from './coloring.js';
import { monitorOptions, type monitorFields, type MonitorOptions, type MonitorSettings } from './options.js';
import { quantityOf, stepped, type ElementPlot, type Plot, type StepPlot } from './plot.js';
import { plotScene, plotTokens, type PlotLook } from './scene.js';
import { bandOf, colorScale, displayOf, individualLimit, keysOf, recordedOf, scaleKey, traced, traceOf, usual, type Chosen, type Trace, type TraceKeys } from './trace.js';

/** What a monitor shows, and what it looks like. */
interface MonitorOf {
  /** The run shown. */
  run(): RunSession | null;
  readonly preferences: Preferences<typeof monitorFields & typeof rendererFields>;
  readonly appearance: Appearance;
  /** The palettes that mappings share. */
  palettes(): Look;
  /** The case, whose models say what a run of it can record. */
  document(): CaseDocument;
  /** The outputs the next run records, by target. */
  monitored(): ReadonlyMap<string, ReadonlySet<string>>;
}
/** What a trace asks of a run's recording. */
interface Asked { readonly trace: Trace; readonly by: Grouping | null; readonly reference: number | null }

/**
 * What a case's monitor plots of the run shown. A trace is kept by name from run to run. What is drawn of one stays until the recording
 * holds the next, but nothing draws in place of an output that the run did not record.
 */
export class Monitor {
  /** Whether what is shown of the run is on screen: its time waits for the views that are. */
  shown = $state(true);
  #keys = $state.raw<TraceKeys>(usual);
  #drawn = $state.raw<{ readonly run: RunSession; readonly asked: Asked; readonly plot: ElementPlot }>();
  readonly #stop: () => void;

  constructor(private readonly of: MonitorOf, keys = usual) {
    this.#keys = keys;
    this.#stop = $effect.root(() => {
      $effect(() => { const { run } = this; if (run) return this.#read(run); });
      // Many lines need more of the renderer's memory than the network does.
      const dense = $derived(!!this.plot && !stepped(this.plot) && !this.plot.band && quantityOf(this.plot).count > individualLimit);
      $effect(() => { if (dense) { denseLines(true); return () => denseLines(false); } });
    });
  }
  readonly run = $derived.by(() => this.of.run());
  /** What is shown of the run: its plot, as each opens with, or the summary of its solve. */
  view: 'plot' | 'summary' = $derived.by(() => { void this.run; return 'plot'; });
  /** What the run shown records, once it has recorded a row. */
  readonly quantities: readonly Quantity[] = $derived.by(() => this.run?.quantities ?? []);
  readonly #recordable = $derived.by(() => recordableOf(this.of.document()));
  /** What it can plot: what is monitored, what the run shown recorded, and IDA's steps, which every run holds. */
  readonly outputs: readonly Recordable[] = $derived.by(() => {
    const recorded = new Map(this.quantities.map(quantity => [quantity.key, quantity])), monitored = this.of.monitored();
    const known = this.#recordable.flatMap(output => {
      const quantity = recorded.get(output.key);
      recorded.delete(output.key);
      return quantity ?? (monitored.get(targetKey(targetOfTable(output.scope)))?.has(output.output) ? output : []);
    });
    return [...known, ...recorded.values(), ...stepOutputs];
  });
  readonly options: MonitorOptions = $derived.by(() => monitorOptions(this.of.preferences.value.plot));
  /** What is chosen of them. */
  readonly trace: Chosen = $derived.by(() => traceOf(this.#keys, this.outputs));
  /** What is chosen, by name. */
  get keys() { return this.#keys; }
  /** What a run has to record of what its user chose. */
  readonly wanted = $derived.by((): readonly WantedOutput[] => {
    const { x, y, color } = this.#keys, chosen = [x, y, color];
    return this.#recordable.filter(({ key }) => chosen.includes(key)).map(({ scope, output }) => ({ ...targetOfTable(scope), output: monitorOf(output) }));
  });
  /** Whether the run shown lacks `output`, which waits for the next. */
  later(output: Recordable) { return !!this.run?.recorded && !isStep(output) && !isRecorded(output); }
  /** What is to be drawn: the trace, once the run has recorded it. */
  readonly #recorded = $derived.by(() => recordedOf(this.trace));
  /** The value of IDA's steps chosen, which is drawn in place of the recording once the run's are read. */
  readonly #step = $derived.by(() => {
    const { y } = this.trace;
    return y && isStep(y) ? y : null;
  });
  readonly #steps = $derived.by((): StepPlot | null => this.#step && this.run?.steps ? { x: null, y: this.#step, color: null, basis: 'value' } : null);
  readonly display = $derived.by(() => this.#recorded ? displayOf(this.#recorded, this.options.display) : { canGroup: false, grouped: false, canFillToZero: false });

  // Each step repeats only what it reads, so a style asks nothing of the recording and commands no camera.
  readonly #by = $derived.by(() => this.display.grouped ? this.options.groupBy : null);
  readonly #asked = $derived.by((): Asked | null => {
    const { run } = this, trace = this.#recorded;
    return run && trace ? { trace, by: this.#by, reference: referenced(trace.basis) ? run.recording.reference : null } : null;
  });
  /** What is drawn. */
  readonly plot = $derived.by((): Plot | null => this.#steps
    ?? (this.#drawn && this.#recorded && this.#drawn.run === this.run && this.run.recording.sources.length ? this.#drawn.plot : null));
  /** Whether something else is to be drawn once it is recorded. */
  readonly pending = $derived.by(() => {
    const { run } = this;
    // IDA's steps are held once the run has ended and they are read.
    if (run && this.#step) return !this.#steps && (run.busy || run.solved) && !run.error;
    return !!run && !run.recording.error && (this.plot ? this.#drawn!.asked !== this.#asked : run.recorded ? !!this.#recorded : run.busy);
  });
  readonly #camera = $derived.by(() => this.run && new PlotCamera(this.run));

  /** Reads `run`'s recording for as long as it is the one shown. */
  #read(run: RunSession) {
    const reader = run.recording.reader(), camera = untrack(() => this.#camera!);
    $effect(() => { reader.shown = this.shown && this.view === 'plot'; });
    $effect(() => {
      const asked = this.#asked;
      if (asked) this.#want(reader, asked);
      // IDA's steps are no part of the recording, and time waits for a reader that has yet to ask.
      else if (this.#step) reader.want([]);
    });
    $effect(() => { if (this.#step && run.solved) untrack(() => run.readSteps()); });
    $effect(() => {
      const asked = this.#asked, { options } = this, ready = reader.ready;
      // IDA's steps are framed as they are read.
      void this.#steps;
      untrack(() => {
        if (asked && ready && this.#drawn?.asked !== asked)
          this.#drawn = { run, asked, plot: { ...asked.trace, band: reader.band, baseHz: run.request.document.details.baseHz, timeline: run.timeline } };
        if (this.plot) camera.frame(this.plot, options);
      });
    });
    return () => reader.close();
  }
  #want(reader: Reader, { trace, by, reference }: Asked) {
    if (by) { reader.want([], untrack(() => bandOf(trace, by, this.quantities)), reference); return; }
    const { x, y, color, basis } = trace, table = quantityOf(trace).scope;
    const read = (quantity: Quantity | null, basis: Trace['basis']): SampledField[] => quantity ? [{ table, field: fieldOf({ output: quantity.output, basis }) }] : [];
    reader.want([...read(y, basis), ...read(x, 'value'), ...read(color, 'value')]);
  }

  /** Traces other outputs, or measures them another way, where that can be. */
  select(change: Partial<Chosen>) {
    const next = traced(this.trace, change);
    if (next && JSON.stringify(keysOf(next)) !== JSON.stringify(keysOf(this.trace))) this.#keys = keysOf(next);
  }
  /** Draws it by `change`, over what the site sets. */
  configure(change: MonitorSettings) {
    const { preferences } = this.of;
    preferences.set({ plot: { ...preferences.own.plot, ...change } });
  }
  /** Draws it as the site sets again; null while it does. */
  readonly reset = $derived.by(() => this.of.preferences.modified('plot') ? () => this.of.preferences.reset(['plot']) : null);

  #scale(axis: 'x' | 'y') { const { x, y, basis } = this.trace; return scaleKey(axis === 'x' ? { quantity: x, basis: 'value' } : { quantity: y, basis }); }
  /** The limits set of an axis, which its quantity keeps as it is measured; null fits it. */
  limits(axis: 'x' | 'y'): TimeRange | null { return this.options[`${axis}Range`]?.[this.#scale(axis)] ?? null; }
  limit(axis: 'x' | 'y', limits: TimeRange | null) {
    const name = `${axis}Range` as const, { [this.#scale(axis)]: _, ...others } = this.options[name] ?? {};
    this.configure({ [name]: limits ? { ...others, [this.#scale(axis)]: limits } : others });
  }

  /** Where the plot is told to look: a new one commands its view. */
  get camera() { return this.plot ? this.#camera?.commanded : undefined; }
  /** Where a new view of it opens. */
  get opening(): Viewport { return this.#camera?.opening ?? { x: null, y: null }; }
  /** Remembers where a gesture left its view. */
  viewport(viewport: Viewport) { this.#camera?.leave(viewport); }
  fit() { this.#camera?.fit(); }

  scene(typography?: PlotLook['typography']): Scene {
    const { appearance, preferences } = this.of;
    return plotScene(this.plot, this.options, { settings: preferences.value, appearance, palettes: this.of.palettes(), typography });
  }
  /** What a picture draws of it: its views, and the axis that time runs along, if either does; null without a plot on screen. */
  picture(): { readonly views: readonly View[]; readonly time: 'x' | 'y' | null } | null {
    const { plot, run } = this, views = [...run?.clock.views ?? []].filter(view => 'x' in view.camera);
    return plot && views.length ? { views, time: !plot.x ? 'x' : !plot.y ? 'y' : null } : null;
  }

  // The values are read again only when they could answer otherwise.
  readonly #colored = $derived.by(() => colorScale(this.trace, this.options.colorBy)?.quantity ?? null);
  readonly #values = $derived.by(() => valuesOf(this.run, this.#colored));
  /** How its lines are colored, to edit. */
  readonly coloring = $derived.by(() => coloringOf(this, this.#values, this.of.appearance.colors(plotTokens).trace));
  /** What its colors look like. */
  get look() { return this.of.palettes(); }

  close() { this.#stop(); }
}
