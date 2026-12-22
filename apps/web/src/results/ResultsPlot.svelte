<script lang="ts">
  import {
    channelLabel, controlsOf, derivedOutput, errorMessage, focusOf, leastSpan,
    measureUnit, mergeTheme, PlotElements, plotMarks, renderSignal, resolveControls, sameReference,
    type Playhead, type PlotData, type PlotViewport,
  } from 'workspace';
  import { getAbortSignal, onMount } from 'svelte';
  import type { ElementRef } from 'formats';
  import type { TimeRange } from 'solver';
  import { getSession, getWorkspace } from '../context.js';
  import { View, type Camera, type Hit, type Scene } from 'latkit';
  import { sampleFrame, sampleTime } from './sample.js';
  import { latkit, menuTarget } from '../ui/latkit.js';
  import { colorHex, themeColors } from '../ui/theme.js';

  let { plot, pending, opening, playhead, onseek, onviewport, ontimerange, onretry }: {
    pending: boolean;
    plot: PlotData | undefined; playhead: Playhead;
    /** Where the view opens: where gestures last left the camera. */
    opening: PlotViewport;
    /** Draws the plot again in a new view, once this one cannot draw. */
    onretry: () => void;
    /** The time picked on the plot or by dragging the playhead. */
    onseek: (time: number) => void;
    /** The camera a gesture left. */
    onviewport: (viewport: PlotViewport) => void;
    /** The visible time window, including changes while the camera follows playback. */
    ontimerange: (range: TimeRange | null) => void;
  } = $props();
  const workspace = getWorkspace(), session = getSession(), { notices, preferences } = workspace;
  const monitor = $derived(session.monitor);
  const selected = $derived(workspace.selected), hovered = $derived(workspace.hovered);
  const onhover = (ref: ElementRef | null) => workspace.hover('plot', ref);
  let canvas: HTMLCanvasElement;
  let view = $state.raw<View>();
  let error = $state('');
  /** Why results the plot draws are missing, until they are read: latkit reads them again on its own, after a wait. */
  let missing = $state('');
  let invalid = $state('');
  let ready = $state(false), framingAxes = $state(false);
  const busy = $derived(!error && (pending || !ready || framingAxes));
  let typography = $state.raw<{ font: string; size: number }>();
  let hit = $state.raw<Hit | null>(null);
  let following = $state(false);
  let colorValue = $state<number | null>(null);
  const nativeCamera = ({ x, y, follow }: PlotViewport): Camera | undefined =>
    x ? { x: [...x], y: y ? [...y] : null, follow: follow ?? null } : undefined;
  /** Moves the camera as commanded: a plot of `[x, y]` without an x range frames what it draws, and keeps a y range set. */
  async function command(live: View, target: PlotViewport, signal: AbortSignal) {
    const camera = nativeCamera(target);
    if (camera) { live.camera = camera; return; }
    const framed = await live.fit(undefined, { signal });
    signal.throwIfAborted();
    if (target.y && framed && 'x' in framed) live.camera = { x: framed.x, y: [...target.y], follow: null };
  }
  let reported: TimeRange | undefined;
  function report(live: View) {
    const camera = live.camera;
    if (plot?.x || !('x' in camera)) return;
    const [from, to] = camera.x;
    if (reported?.[0] === from && reported[1] === to) return;
    reported = [from, to];
    ontimerange(reported);
  }
  let appliedView: View | undefined;
  let appliedCamera: PlotViewport | undefined;
  export function focus() { canvas.focus({ preventScroll: true }); }
  const sources = $derived(plot ? [plot.source, plot.from] : []);
  const camera = $derived(plot?.camera);
  const quantity = $derived(plot?.y ?? plot?.x);
  const unit = $derived(plot && quantity ? measureUnit(quantity.unit, plot.basis) : '');
  const display = (output: string) => derivedOutput(output)?.label ?? output;
  const title = (name: string, unit: string) => unit ? `${display(name)} (${unit})` : display(name);
  const xTitle = $derived(plot?.x ? title(plot.x.output, plot.x.unit) : title('Time', 's')), yTitle = $derived(plot?.y ? title(plot.y.output, unit) : title('Time', 's'));
  const elements = $derived(plot && new PlotElements(plot.source.name, plot.table, plot.y ?? plot.x!, plot.groups));
  const named = (ref: ElementRef | null) => { const channel = elements?.of(ref); return channel ? channelLabel(channel) : ''; };
  const inspectionId = $props.id();
  const inspection = $derived([selected && elements?.of(selected) ? 'Selected: ' + named(selected) : '', hovered && elements?.of(hovered) ? 'Hovered: ' + named(hovered) : ''].filter(Boolean).join('. '));
  const localChannel = $derived(elements?.channel(hit?.row ?? null));
  const hoveredChannel = $derived(localChannel && sameReference(localChannel.element, hovered) ? localChannel : elements?.of(hovered));
  const group = $derived(elements?.group(hit?.row ?? null));
  const sample = $derived(hit && (group || localChannel && localChannel === hoveredChannel) ? hit.sample : undefined);
  const extra = $derived(plot?.color && plot.color !== plot.x && (plot.color !== quantity || plot.basis !== 'value') ? plot.color : null);
  const frame = $derived(sampleFrame(sample));
  $effect(() => {
    const ref = hoveredChannel?.element, row = frame, color = extra;
    colorValue = null;
    if (!plot || !color || !ref || row === undefined) return;
    const signal = getAbortSignal();
    void plot.valueAt(color, ref, row, signal).then(value => {
      if (!signal.aborted) colorValue = value;
    }, () => {});
  });
  const numbers = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 6 });
  const reading = (name: string, value: number, unit: string) => [name, numbers.format(value), unit].filter(Boolean).join(' ');
  /** The hovered sample on the plot's axes; the color's own reading arrives later. */
  const readings = $derived(!plot || !quantity || !hit || !sample ? [] : [
    plot.x && sample.across !== undefined ? reading(display(plot.x.output), sample.across, plot.x.unit) : '',
    plot.y ? reading(plot.x ? display(quantity.output) : '', sample.value, unit) : '',
  ].filter(Boolean));
  const value = $derived([...readings, sample && extra && colorValue !== null ? reading(display(extra.output), colorValue, extra.unit) : '']
    .filter(Boolean).join(', '));
  const label = $derived(group ? group.label + (hit?.mark?.endsWith('/mean') ? ' (mean)' : hit?.mark?.endsWith('/least') ? ' (minimum)' : ' (maximum)')
    : hoveredChannel ? channelLabel(hoveredChannel) : '');
  const at = $derived(sampleTime(sample));
  let detailBelow = $state(false);
  const palette = $derived.by(() => {
    void preferences.theme; void preferences.contrast;
    return themeColors({ background: '--color-surface-1', grid: '--color-graph-grid', text: '--color-text-1', ticks: '--color-text-3',
      hover: '--color-graph-hover', selected: '--color-graph-selection', trace: '--color-primary-text' });
  });
  // A click or playhead drag picks time. Other drags pan by default.
  const controls = $derived(controlsOf(preferences.value, preferences.motion));
  const marks = $derived(plot ? plotMarks(plot, monitor, {
    firstColor: palette.trace, highContrast: preferences.contrast === 'high', settings: preferences.value, colorHex,
  }) : []);
  const theme = $derived.by(() => {
    const minimum = preferences.contrast === 'high' ? 7 : 4.5;
    const merged = mergeTheme({ base: preferences.theme, background: palette.background, grid: { color: palette.grid },
      padding: 2, focus: focusOf(preferences.value, palette), text: { color: palette.ticks, ...typography },
      plot: { playhead: palette.text } }, monitor.theme ?? {});
    return { ...merged, contrast: Math.max(minimum, merged.contrast ?? minimum) };
  });
  const scene = $derived<Scene>({
    ease: 0, theme,
    // The dock names what the plot shows; latkit draws no title of its own.
    space: { plot: { ahead: monitor.ahead,
      x: { ...plot?.x && { minSpan: leastSpan({ output: plot.x.output, basis: 'value' }) }, ...monitor.x, label: null, grid: monitor.grid },
      y: { ...plot?.y && { minSpan: leastSpan({ output: plot.y.output, basis: plot.basis }) }, ...monitor.y, label: null, grid: monitor.grid } } },
    marks,
    controls: resolveControls({ ...controls, gestures: { ...controls.gestures, 'shift+primary': 'zoomBox' } },
      monitor.controls, preferences.motion === 'reduce'),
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
        const initial = opening, commanded = camera, framing = nativeCamera(initial);
        // Without a camera, the view frames what it draws.
        live = await View.create(canvas, scene, { gpu, signal, interactivePixelRatio: 1.5, sources, ...framing && { camera: framing } });
        if (signal.aborted) { live.destroy(); live = undefined; signal.throwIfAborted(); return; }
        following = !!initial.follow;
        if (disposed) { live.destroy(); return; }
        if (!framing && initial.y) await command(live, initial, signal);
        if (disposed) return;
        appliedView = live; appliedCamera = commanded;
        listeners.push(
          live.on('menu', event => {
            const ref = menuTarget(event, row => elements?.channel(row)?.element, elements?.of(selected) ? selected : null);
            if (!ref) return;
            const [x, y] = event.trigger.point, box = canvas.getBoundingClientRect();
            canvas.focus({ preventScroll: true });
            workspace.openMenu(ref, { x: box.left + x, y: box.top + y }, 'monitor');
          }),
          live.on('at', at => onseek(at)),
          live.on('click', ({ hit }) => {
            if (plot?.x && hit.sample && elements?.channel(hit.row)) onseek(hit.sample.at);
          }),
          live.on('open', ({ hit }) => {
            const ref = elements?.channel(hit.row)?.element;
            if (ref) workspace.openElement(ref);
          }),
          live.on('hovered', event => {
            hit = event.hit;
            detailBelow = !!hit && event.trigger.point[1] < canvas.clientHeight / 2;
            onhover(elements?.channel(hit?.row ?? null)?.element ?? null);
            // The description is read when focus arrives; each step is said as it is taken.
            if (event.trigger.device === 'keyboard') notices.step(label ? [label, ...readings, at].filter(Boolean).join(', ') : '');
          }),
          live.on('selection', ({ rows, trigger }) => {
            if (!trigger || !plot || plot.groups || !elements) return;
            const row = rows.find(row => row.data === elements?.data && row.ids.length);
            const picked = row ? { data: row.data, table: row.table, id: row.ids[0]! } : null;
            workspace.chooseOnCanvas(elements?.channel(picked)?.element ?? null);
          }),
          live.on('area', () => report(live!)),
          live.on('camera', next => {
            if (!('x' in next)) return;
            following = !!next.follow;
            report(live!);
            onviewport({ x: [...next.x], y: next.y ? [...next.y] : null, follow: next.follow ?? null });
          }),
          // The recording keeps refining while valid frames are on screen: the plot is ready once one is drawn.
          live.on('waiting', () => { ready ||= live!.stats.frames > 0; }),
          // A file of the recording that could not be read is listed under its name until it is.
          live.on('failures', failures => {
            const reads: string[] = [], settings: string[] = [];
            for (const failure of failures) {
              const root = failure.steps?.[0];
              if (sources.some(s => root === s.name || failure.path === s.name) || failure.code === 'io') reads.push(failure.reason);
              else settings.push(failure.message);
            }
            missing = reads.join('. '); invalid = settings.join('. ');
          }),
          live.on('error', failure => { error = failure.message; }));
        view = live;
      } catch (cause) { if (!disposed) error = errorMessage(cause); }
    })();
    return () => { disposed = true; abort.abort(); onhover(null); ontimerange(null); observer.disconnect(); listeners.forEach(off => off()); live?.destroy(); };
  });
  $effect(() => { if (view && view.scene !== scene) view.scene = scene; });
  // Keep the view and its axes mounted between runs. Only the marks and their data come and go.
  $effect(() => {
    const live = view;
    if (!live) return;
    const current = live.sources;
    if (current.length !== sources.length || sources.some((source, i) => source !== current[i])) live.sources = sources;
  });
  $effect(() => {
    const live = view;
    if (!live) return;
    const signal = getAbortSignal();
    void live.done({ signal }).then(() => { if (!signal.aborted) ready = true; }, () => {});
  });
  $effect(() => { if (view) view.selection = elements?.rows(selected) ?? []; });
  $effect(() => { if (view) view.hovered = plot?.groups ? null : elements?.row(hovered) ?? null; });
  $effect(() => { if (view) return playhead.attach(view); });
  // Only a command moves the camera: Fit, a new measure, other axes, or a new run.
  $effect(() => {
    const current = view, commanded = camera;
    if (!current || !commanded || (current === appliedView && commanded === appliedCamera)) return;
    const abort = new AbortController(), signal = renderSignal(abort.signal);
    hit = null;
    framingAxes = true;
    following = !!commanded.follow;
    appliedView = current; appliedCamera = commanded;
    void command(current, commanded, signal)
      .then(() => current.done({ signal }))
      .then(() => { if (!abort.signal.aborted) report(current); })
      .catch(cause => { if (!abort.signal.aborted) error = errorMessage(cause); })
      .finally(() => { if (!abort.signal.aborted) framingAxes = false; });
    return () => abort.abort();
  });
  // Following changes the effective x range without a camera event. Read it after the native frame.
  $effect(() => {
    const live = view;
    if (!live || !following) return;
    void playhead.time;
    report(live);
  });
  notices.watch(() => error ? 'Plot failed. ' + error : '', () => ({ action: { label: 'Retry plot', run: onretry } }));
  notices.watch(() => invalid ? 'Plot error. ' + invalid : '');
  // It clears once they are read; Retry reads them at once rather than after latkit's wait, up to a minute.
  notices.watch(() => !error && missing ? 'Incomplete plot data. ' + missing : '',
    () => ({ action: { label: 'Retry', run: () => plot?.source.refresh() } }));
</script>

<div class="plot-canvas">
  <span class="sr-only" id={inspectionId}>{inspection}</span>
  <canvas bind:this={canvas} tabindex={error ? -1 : 0} aria-busy={busy} aria-describedby={inspectionId} onblur={() => notices.step('')}
    aria-label={!plot || !quantity ? 'Simulation plot' : (plot.x ? `${yTitle} against ${xTitle}` : `${quantity.label} plot${unit ? ` (${unit})` : ''}, time in seconds`)}></canvas>
  <output class={['trace-detail', { below: detailBelow }]} aria-label="Hovered series" aria-live="off" hidden={!label}>
    {#if label}<bdi>{label}</bdi> <span>{value}</span> <span>{at}</span>{/if}
  </output>
</div>

<style>
  .plot-canvas { position: relative; height: 100%; min-height: 0; }
  canvas { display: block; width: 100%; height: 100%; font: var(--type-caption); }
  .trace-detail {
    position: absolute; inset-block-start: var(--spacing-xs); inset-inline-end: var(--spacing-sm);
    max-width: calc(100% - 2 * var(--spacing-sm)); padding: var(--spacing-2xs) var(--spacing-compact);
    border-radius: var(--radius-sm); pointer-events: none; background: var(--color-surface-1);
    font: var(--type-caption); font-variant-numeric: tabular-nums; color: var(--color-text-2);
    text-align: end; overflow-wrap: anywhere;
  }
  .trace-detail.below { inset-block: auto var(--spacing-xs); }
  .trace-detail bdi { color: var(--color-text-1); font-weight: var(--weight-emphasis); }
  .trace-detail span:not(:empty) { margin-inline-start: var(--spacing-xs); }
</style>
