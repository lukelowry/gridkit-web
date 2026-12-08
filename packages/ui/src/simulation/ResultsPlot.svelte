<script lang="ts">
  import { watchNotice } from '../ui/toasts.svelte.js';
  import { onMount } from 'svelte';
  import type { ElementRef } from '@gridkit/library';
  import { channelLabel } from './channels.js';
  import { sameReference } from '../domain/entries.js';
  import { attachTraceMenu, PlotElements, type TraceMenu } from './inspection.js';
  import { field, View, type Camera, type Lines, type Scene, type Hit } from 'latkit';
  import { colorDomain, traceColorSource, timeField, timeSteps, traceColormap, bandField, fromField, plotDataset, plotReferenceDataset, seriesField, type MonitorOptions, type PlotAxis, type PlotData, type PlotViewport } from './plot.js';
  import { measured } from './sampled.js';
  import type { Playhead } from './playhead.svelte.js';
  import { leastSpan, measureUnit } from '../domain/measure.js';
  import type { PreferencesState } from '../preferences/state.svelte.js';
  import { controlsOf, focusOf, latkit, renderSignal, resolveControls } from '../ui/latkit.js';
  import { themeColors } from '../ui/color.js';
  import { mergeTheme } from '../domain/views.js';
  import { errorMessage } from '../ui/errors.js';

  let { plot, opening, playhead, preferences, monitor, onseek, onviewport, onaxis, onretry, selected, hovered, onselect, onmenu, onhover, ondetail }: {
    selected: ElementRef | null; hovered: ElementRef | null;
    onmenu: TraceMenu;
    onselect: (ref: ElementRef | null) => void; onhover: (ref: ElementRef | null) => void;
    ondetail: (detail: { label: string; value: string; at: string } | null) => void;
    plot: PlotData; playhead: Playhead; preferences: PreferencesState; monitor: MonitorOptions;
    /** Where the view opens: where gestures last left the camera. */
    opening: PlotViewport;
    /** Draws the plot again in a new view, once this one cannot draw. */
    onretry: () => void;
    onseek: (time: number) => void;
    /** The times and values a gesture put in view. */
    onviewport: (viewport: PlotViewport) => void;
    /** Where the time axis is drawn, whenever it moves: a resize, a zoom, or wider value labels. */
    onaxis: (axis: PlotAxis) => void;
  } = $props();
  let canvas: HTMLCanvasElement;
  let view = $state.raw<View>();
  let error = $state('');
  /** Why results the plot draws are missing, until they are read: latkit reads them again on its own, after a wait. */
  let missing = $state('');
  let invalid = $state('');
  let ready = $state(false);
  let typography = $state.raw<{ font: string; size: number }>();
  let hit = $state.raw<Hit | null>(null);
  let following = $state(false);
  let reported: PlotAxis | undefined;
  const nativeCamera = (state: PlotViewport): Camera => ({
    x: [...state.x], y: state.y ? [...state.y] : null, follow: state.follow ?? null,
  });
  function report(live: View) {
    const camera = live.camera, [left, , width] = live.area;
    if (!width || !('x' in camera)) return;
    const [from, to] = camera.x, right = canvas.clientWidth - left - width;
    if (reported?.from === from && reported.to === to && reported.left === left && reported.right === right) return;
    onaxis(reported = { left, right, from, to });
  }
  let appliedView: View | undefined;
  let appliedCamera: PlotViewport | undefined;
  export function focus() { canvas.focus({ preventScroll: true }); }
  // Each changes only when what is drawn does, so a new camera re-derives nothing.
  const sources = $derived([plot.source, plot.from]), table = $derived(plot.table), quantity = $derived(plot.quantity), camera = $derived(plot.camera);
  const unit = $derived(measureUnit(quantity.unit, plot.basis));
  const elements = $derived(new PlotElements(table, plot.groups ? [] : quantity.channels, plot.groups));
  const inspectionId = $props.id();
  const inspection = $derived([selected && elements.channels(selected)[0] ? 'Selected: ' + channelLabel(elements.channels(selected)[0]!) : '', hovered && elements.channels(hovered)[0] ? 'Hovered: ' + channelLabel(elements.channels(hovered)[0]!) : ''].filter(Boolean).join('. '));
  const localChannel = $derived(elements.channel(hit?.row ?? null));
  const hoveredChannel = $derived(localChannel && sameReference(localChannel.element, hovered) ? localChannel : elements.channels(hovered)[0]);
  const group = $derived(elements.group(hit?.row ?? null));
  const sample = $derived(hit && (group || elements.channel(hit.row) === hoveredChannel) ? hit.sample : undefined);
  const numbers = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 6 });
  $effect(() => ondetail(group || hoveredChannel ? { label: group ? group.label + (hit?.mark?.split('/')[0] === 'mean' ? ' (mean)' : ' (maximum)') : channelLabel(hoveredChannel!), value: sample ? numbers.format(sample.value) + (unit ? ' ' + unit : '' ) : '', at: sample ? sample.at.toFixed(3) + ' s' : '' } : null));
  const palette = $derived.by(() => {
    void preferences.theme; void preferences.contrast;
    return themeColors({ background: '--color-surface-1', grid: '--color-graph-grid', text: '--color-text-1', ticks: '--color-text-3',
      hover: '--color-graph-hover', selected: '--color-graph-selection', trace: '--color-primary-text' });
  });
  // Input and highlights follow the settings the network follows; pressing or dragging across the plot moves the time shown.
  const controls = $derived(controlsOf(preferences.value, preferences.motion));
  const marks = $derived.by<Lines[]>(() => {
    // A group's band is a field of its table for the measure shown. A series is one field of its table, as the run records it,
    // which the scene measures from the series' value at the reference; its color reads the value drawn.
    const source = traceColorSource(monitor.colorBy, null, quantity, null, plot.basis);
    const ramp = traceColormap(monitor, palette.trace, source);
    const scale = source && monitor.colorScales?.[source.key];
    const marksFor = (step?: number): Lines[] => {
      const name = (key: string) => step === undefined ? key : timeField(key, step, plot.timeColors!.interpolation);
      const band = (part: Parameters<typeof bandField>[0]) => name(bandField(part, plot.basis, plot.reference));
      const drawn = plot.groups ? field(band('mean')) : measured(field(name(seriesField)), field(fromField).from([plotReferenceDataset, table]), plot.basis);
      const timeline = plot.timeColors?.timeline;
      const color = timeline && step !== undefined ? { colormap: ramp, value: timeline[1] * step / (timeSteps - 1), ...colorDomain(scale ?? undefined, timeline) }
        : monitor.colorBy === 'value' ? { colormap: ramp, value: drawn, ...colorDomain(scale ?? undefined) } : { colormap: ramp, value: '$series' };
      const trace: Lines = { lines: [plotDataset, table], trace: drawn, interpolation: monitor.interpolation, color,
        width: preferences.contrast === 'high' ? Math.max(2.5, monitor.width) : monitor.width, ...monitor.glow && { glow: monitor.glow } };
      return plot.groups ? [{ ...trace, name: name('band'), trace: band('greatest'), fill: band('least') }, { ...trace, name: name('mean') }]
        : [{ ...trace, ...monitor.fill === 'baseline' && { fill: monitor.baseline } }];
    };
    return plot.timeColors ? Array.from({ length: timeSteps }, (_, i) => marksFor(i)).flat() : marksFor();
  });
  const theme = $derived.by(() => {
    const minimum = preferences.contrast === 'high' ? 7 : 4.5;
    const merged = mergeTheme({ base: preferences.theme, background: palette.background, grid: { color: palette.grid },
      padding: 2, focus: focusOf(preferences.value, palette), text: { color: palette.ticks, ...typography },
      plot: { playhead: palette.text }, line: { fill: monitor.fillOpacity } }, monitor.theme ?? {});
    return { ...merged, contrast: Math.max(minimum, merged.contrast ?? minimum) };
  });
  const scene = $derived<Scene>({
    ease: 0, theme, ...monitor.title !== undefined && { title: monitor.title },
    space: { plot: { ahead: monitor.ahead, x: { label: null, ...monitor.x },
      y: { label: null, minSpan: leastSpan({ output: quantity.output, basis: plot.basis }), ...monitor.y } } },
    marks,
    controls: resolveControls({ ...controls, gestures: { ...controls.gestures, primary: 'scrub' } }, monitor.controls, preferences.motion === 'reduce'),
  });

  onMount(() => {
    let disposed = false;
    let live: View | undefined;
    const listeners: (() => void)[] = [];
    const abort = new AbortController();
    const signal = renderSignal(abort.signal);
    // Resolve the shared caption role once and on resize, never on playback frames.
    const readTypography = () => {
      const css = getComputedStyle(canvas), font = css.fontFamily, size = parseFloat(css.fontSize);
      if (typography?.font !== font || typography?.size !== size) typography = { font, size };
    };
    readTypography();
    const observer = new ResizeObserver(readTypography);
    observer.observe(canvas);
    void (async () => {
      try {
        const gpu = await latkit(signal);
        signal.throwIfAborted();
        const initial = opening, command = camera;
        live = await View.create(canvas, scene, { gpu, signal, sources, camera: nativeCamera(initial) });
        if (signal.aborted) { live.destroy(); live = undefined; signal.throwIfAborted(); return; }
        following = !!initial.follow;
        if (disposed) { live.destroy(); return; }
        appliedView = live; appliedCamera = command;
        listeners.push(attachTraceMenu(live, canvas, row => elements.channel(row)?.element,
          () => elements.channels(selected).length ? selected : null, onmenu), live.on('at', at => onseek(at)), live.on('hovered', event => { hit = event.hit; onhover(elements.channel(hit?.row ?? null)?.element ?? null); }),
          live.on('selection', ({ rows, trigger }) => {
            if (!trigger || plot.groups) return;
            const row = rows.find(row => row.data === plotDataset && row.table === table && row.ids.length);
            onselect(elements.channel(row ? { data: row.data, table: row.table, id: row.ids[0]! } : null)?.element ?? null);
          }),
          // A resize or wider value labels move where marks draw; a pan or a zoom moves the times.
          live.on('area', () => report(live!)),
          live.on('camera', camera => {
            if (!('x' in camera)) return;
            following = !!camera.follow;
            report(live!);
            onviewport({ x: [...camera.x], y: camera.y ? [...camera.y] : null, follow: camera.follow ?? null });
          }),
          // The recording keeps refining while valid frames are on screen: the plot is ready once one is drawn.
          live.on('waiting', () => { ready ||= live!.stats.frames > 0; }),
          // A file of the recording that could not be read is listed under its name until it is.
          live.on('failures', failures => {
            const reads: string[] = [], settings: string[] = [];
            for (const failure of failures) {
              const root = failure.steps?.[0];
              const sourceError = root === plotDataset || failure.path === plotDataset || failure.code === 'io';
              if (sourceError) reads.push(failure.reason);
              else settings.push(failure.message);
            }
            missing = reads.join('. '); invalid = settings.join('. ');
          }),
          live.on('error', failure => { error = failure.message; }));
        view = live;
      } catch (cause) { if (!disposed) error = errorMessage(cause); }
    })();
    return () => { disposed = true; abort.abort(); onhover(null); ondetail(null); observer.disconnect(); listeners.forEach(off => off()); live?.destroy(); };
  });
  $effect(() => { if (view) view.scene = scene; });
  // Every choice reads the run's one recording and the reference beside it, so only a recording opened again swaps what the view draws.
  $effect(() => { if (view && sources.some((source, index) => view!.sources[index] !== source)) view.sources = sources; });
  $effect(() => { if (view) view.selection = elements.rows(selected); });
  $effect(() => { if (view && !plot.groups) view.hovered = hoveredChannel ? { data: plotDataset, table, id: hoveredChannel.column } : null; });
  $effect(() => { if (view) return playhead.attach(view); });
  // Only a command moves the camera: Fit, a new measure, or a new run.
  $effect(() => {
    const current = view, commanded = camera;
    if (!current || (current === appliedView && commanded === appliedCamera)) return;
    current.camera = nativeCamera(commanded);
    following = !!commanded.follow;
    appliedView = current; appliedCamera = commanded;
    // A command raises no camera event: the scrubber reads the times it put in view here.
    report(current);
  });
  // Following changes the effective x range without a camera event. Read it after the native frame.
  $effect(() => {
    const live = view;
    if (!live || !following) return;
    void playhead.time;
    report(live);
  });
  watchNotice(() => error ? 'The plot could not be drawn. ' + error : '', () => ({ action: { label: 'Retry plot', run: onretry } }));
  watchNotice(() => invalid ? 'The plot reported a rendering problem. ' + invalid : '');
  // It clears once they are read; Retry reads them at once rather than after latkit's wait, up to a minute.
  watchNotice(() => !error && missing ? 'Some of the plot\'s results could not be read. ' + missing : '',
    () => ({ action: { label: 'Retry', run: () => plot.source.refresh() } }));
</script>

<div class="plot-canvas">
  <span class="sr-only" id={inspectionId}>{inspection}</span>
  <canvas bind:this={canvas} tabindex={error ? -1 : 0} aria-busy={!ready && !error}
    aria-describedby={inspectionId} aria-label={`${quantity.label} plot${unit ? ` (${unit})` : ''}, time in seconds`}></canvas>
</div>

<style>
  .plot-canvas { position: relative; height: 100%; min-height: 0; }
  canvas { display: block; width: 100%; height: 100%; font: var(--type-caption); }
</style>
