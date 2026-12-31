import { fieldOf, referenced, targetOfTable, type SampledField } from 'case';
import type { ElementTarget } from 'formats';
import type { Scene, View } from 'latkit';
import type { Look, MappingGroup } from 'mapping';
import type { Appearance, Preferences } from 'preferences';
import { denseLines, type rendererFields } from 'renderer';
import type { Grouping, Quantity, Reader, RunSession } from 'run';
import type { TimeRange } from 'solver';
import { untrack } from 'svelte';
import { PlotCamera, type Viewport } from './camera.svelte.js';
import { mappingRows, valuesOf, type PlannedOutputs } from './mappings.js';
import { monitorOptions, type monitorFields, type MonitorOptions, type MonitorSettings } from './options.js';
import { quantityOf, type Plot } from './plot.js';
import { plotScene, plotTokens, type PlotLook } from './scene.js';
import { bandOf, colorScale, displayOf, individualLimit, keysOf, scaleKey, traced, traceOf, type Trace, type TraceKeys } from './trace.js';

/** What a monitor shows, and what it looks like. */
interface MonitorOf {
  /** The run shown. */
  run(): RunSession | null;
  readonly preferences: Preferences<typeof monitorFields & typeof rendererFields>;
  readonly appearance: Appearance;
  /** The palettes that mappings share. */
  palettes(): Pick<Look, 'sequential' | 'diverging'>;
  /** What the next run is to record, which its mappings name until then. */
  planned(): readonly PlannedOutputs[];
}
/** What a trace asks of a run's recording. */
interface Asked { readonly trace: Trace; readonly by: Grouping | null; readonly reference: number | null }

/**
 * What a case's monitor plots of the run shown. A trace is kept by name from run to run, and what is drawn of one stays until the
 * recording holds the next.
 */
export class Monitor {
  /** Whether the plot is on screen: a run's time waits for the views that are. */
  shown = $state(true);
  #keys = $state.raw<TraceKeys>({ x: null, y: null, color: null, basis: 'value' });
  #drawn = $state.raw<{ readonly run: RunSession; readonly asked: Asked; readonly plot: Plot }>();
  readonly #stop: () => void;

  constructor(private readonly of: MonitorOf) {
    this.#stop = $effect.root(() => {
      $effect(() => { const { run } = this; if (run) return this.#read(run); });
      // Many lines need more of the renderer's memory than the network does.
      const dense = $derived(!!this.plot && !this.plot.band && quantityOf(this.plot).count > individualLimit);
      $effect(() => { if (dense) { denseLines(true); return () => denseLines(false); } });
    });
  }
  readonly run = $derived.by(() => this.of.run());
  /** What the run shown records, once it has recorded a row. */
  readonly quantities: readonly Quantity[] = $derived.by(() => this.run?.quantities ?? []);
  readonly options: MonitorOptions = $derived.by(() => monitorOptions(this.of.preferences.value.plot));
  /** What is to be drawn of it. */
  readonly trace: Trace = $derived.by(() => traceOf(this.#keys, this.quantities));
  readonly display = $derived.by(() => displayOf(this.trace, this.options.display));

  // Each step repeats only what it reads, so a style asks nothing of the recording and commands no camera.
  readonly #by = $derived.by(() => this.display.grouped ? this.options.groupBy : null);
  readonly #asked = $derived.by((): Asked | null => {
    const { run, trace } = this;
    return run && (trace.x || trace.y) ? { trace, by: this.#by, reference: referenced(trace.basis) ? run.recording.reference : null } : null;
  });
  /** What is drawn. */
  readonly plot = $derived.by(() => this.#drawn && this.#drawn.run === this.run && this.run.recording.sources.length ? this.#drawn.plot : null);
  /** Whether something else is to be drawn once it is recorded. */
  readonly pending = $derived.by(() => {
    const { run } = this;
    return !!run && !run.recording.error && (this.plot ? this.#drawn!.asked !== this.#asked : run.busy || run.recorded);
  });
  readonly #camera = $derived.by(() => this.run && new PlotCamera(this.run));

  /** Reads `run`'s recording for as long as it is the one shown. */
  #read(run: RunSession) {
    const reader = run.recording.reader(), camera = untrack(() => this.#camera!);
    $effect(() => { reader.shown = this.shown; });
    $effect(() => {
      const asked = this.#asked;
      if (asked) this.#want(reader, asked);
    });
    $effect(() => {
      const asked = this.#asked, { options } = this, ready = reader.ready;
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
    const { x, y, color, basis } = trace, target: ElementTarget = targetOfTable(quantityOf(trace).scope);
    const read = (quantity: Quantity | null, basis: Trace['basis']): SampledField[] => quantity ? [{ ...target, field: fieldOf({ output: quantity.output, basis }) }] : [];
    reader.want([...read(y, basis), ...read(x, 'value'), ...read(color, 'value')]);
  }

  /** Traces other quantities, or measures them another way, where that can be. */
  select(change: Partial<Trace>) {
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

  // A row's values are read again only when they could answer otherwise.
  readonly #x = $derived.by(() => this.trace.x);
  readonly #colored = $derived.by(() => colorScale(this.trace, this.options.colorBy)?.quantity ?? null);
  readonly #xValues = $derived.by(() => valuesOf(this.run, this.#x));
  readonly #colorValues = $derived.by(() => valuesOf(this.run, this.#colored));
  /** Its rows of the mappings panel. */
  readonly mappings: MappingGroup = $derived.by(() => ({ id: 'monitor', name: 'Monitor', rows: mappingRows(this, {
    planned: () => this.of.planned(), first: this.of.appearance.colors(plotTokens).trace, values: { x: this.#xValues, color: this.#colorValues } }) }));

  close() { this.#stop(); }
}
