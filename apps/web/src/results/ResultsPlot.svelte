<script lang="ts">
  import {
    channelLabel, controlsOf, derivedOutput, errorMessage, focusOf, leastSpan,
    measureUnit, mergeTheme, PlotElements, plotMarks, renderSignal, resolveControls, sameReference,
    type Playhead, type PlotAxis,
    type PlotData, type PlotViewport, type Quantity,
  } from 'workspace';
  import { onMount } from 'svelte';
  import type { ElementRef } from 'solver';
  import { attachTraceMenu } from './trace-menu.js';
  import { getSession, getWorkspace } from '../context.js';
  import { View, type Camera, type Hit, type Scene } from 'latkit';
  import { latkit } from '../ui/latkit.js';
  import { themeColors } from '../ui/theme.js';

  let { plot, subplot, name, margins, pending, opening, playhead, onseek, onviewport, onaxis, colors, colorRange, colorAt, onretry, ondetail }: {
    ondetail: (detail: { label: string; value: string; at: string } | null) => void;
    pending: string | null;
    plot: PlotData; subplot: PlotData['subplots'][number]; playhead: Playhead;
    name: string;
    margins: Pick<PlotAxis, 'left' | 'right'>;
    /** Where the view opens: where gestures last left the camera. */
    opening: PlotViewport;
    /** Draws the plot again in a new view, once this one cannot draw. */
    onretry: () => void;
    /** The time picked on the plot or by dragging the playhead. */
    onseek: (time: number) => void;
    /** The camera a gesture left. */
    onviewport: (viewport: PlotViewport) => void;
    /** Where the time axis is drawn, whenever it moves: a resize, a zoom, or wider value labels. A plot of `[x, y]` has none. */
    onaxis: (axis: PlotAxis | null) => void;
    /** The ends the traces' colors map through, as the view reports them. */
    colors: Map<string, [number, number]> | null;
    colorRange: [number, number] | null;
    /** `quantity`'s value of `ref` in `frame` of the run. */
    colorAt: (quantity: Quantity, ref: ElementRef, frame: number, signal: AbortSignal) => Promise<number | null>;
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
  const busy = $derived(!error && (!!pending || !ready || framingAxes));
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
  function report(live: View) {
    const camera = live.camera, [start, , width] = live.area;
    const [, endInset, , startInset] = live.insets;
    if (plot.x || !width || !('x' in camera)) return;
    const [from, to] = camera.x, left = start - startInset, right = canvas.clientWidth - start - width - endInset;
    if (natural?.from === from && natural.to === to && natural.left === left && natural.right === right) return;
    onaxis(natural = { left, right, from, to });
  }
  let appliedView: View | undefined;
  let appliedCamera: PlotViewport | undefined;
  export function focus() { canvas.focus({ preventScroll: true }); }
  const sources = $derived(subplot.from ? [subplot.source, subplot.from] : [subplot.source]);
  const camera = $derived(plot.camera);
  // Account for the widest tick labels across the stack without counting our own insets.
  let natural = $state.raw<PlotAxis>();
  $effect(() => {
    if (!view || !natural) return;
    const right = Math.max(0, margins.right - natural.right), left = Math.max(0, margins.left - natural.left);
    if (view.insets[1] !== right || view.insets[3] !== left) view.insets = [0, right, 0, left];
  });
  const quantity = $derived(plot.y ?? plot.x!);
  const unit = $derived(plot.error === 'relative' ? '%' : measureUnit(quantity.unit, plot.basis));
  const display = (output: string) => derivedOutput(output)?.label ?? output;
  const title = (name: string, unit: string) => unit ? `${display(name)} (${unit})` : display(name);
  const xTitle = $derived(plot.x ? title(plot.x.output, plot.x.unit) : title('Time', 's')), yTitle = $derived(plot.y ? title(plot.y.output, unit) : title('Time', 's'));
  const elements = $derived(new PlotElements(subplot.source.name, subplot.tables, subplot.y ?? subplot.x!, subplot.groups));
  const named = (ref: ElementRef | null) => { const channel = elements.of(ref); return channel ? channelLabel(channel) : ''; };
  const inspectionId = $props.id();
  const inspection = $derived([selected && elements.of(selected) ? 'Selected: ' + named(selected) : '', hovered && elements.of(hovered) ? 'Hovered: ' + named(hovered) : ''].filter(Boolean).join('. '));
  const localChannel = $derived(elements.channel(hit?.row ?? null));
  const hoveredChannel = $derived(localChannel && sameReference(localChannel.element, hovered) ? localChannel : elements.of(hovered));
  const group = $derived(elements.group(hit?.row ?? null));
  const sample = $derived(hit && (group || localChannel && localChannel === hoveredChannel) ? hit.sample : undefined);
  // A color quantity other than the axes' reads its own value from the run, once for each frame the hit lies nearest.
  const extra = $derived(plot.color && plot.color !== plot.x && (plot.color !== quantity || plot.basis !== 'value') ? plot.color : null);
  const frame = $derived(sample && Number(sample.frame));
  $effect(() => {
    const ref = hoveredChannel?.element, nearest = frame, drawn = extra;
    colorValue = null;
    if (!drawn || !ref || nearest === undefined) return;
    const abort = new AbortController();
    colorAt(subplot.color ?? drawn, ref, nearest, abort.signal).then(value => { if (!abort.signal.aborted) colorValue = value; }, () => {});
    return () => abort.abort();
  });
  const numbers = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 6 });
  const reading = (name: string, value: number, unit: string) => [name, numbers.format(value), unit].filter(Boolean).join(' ');
  const value = $derived(!hit || !sample ? '' : [
    plot.x && sample.across !== undefined ? reading(display(plot.x.output), sample.across, plot.x.unit) : '',
    plot.y ? reading(plot.x ? display(quantity.output) : '', sample.value, unit) : '',
    extra && colorValue !== null ? reading(display(extra.output), colorValue, extra.unit) : '',
  ].filter(Boolean).join(', '));
  $effect(() => ondetail(group || hoveredChannel && (!name || hit) ? { label: (name ? name + ', ' : '') + (group ? group.label + (hit?.mark?.endsWith('/mean') ? ' (mean)' : hit?.mark?.endsWith('/least') ? ' (minimum)' : ' (maximum)') : channelLabel(hoveredChannel!)),
    value, at: sample ? sample.at.toFixed(3) + ' s' : '' } : null));
  const palette = $derived.by(() => {
    void preferences.theme; void preferences.contrast;
    return themeColors({ background: '--color-surface-1', grid: '--color-graph-grid', text: '--color-text-1', ticks: '--color-text-3',
      hover: '--color-graph-hover', selected: '--color-graph-selection', trace: '--color-primary-text' });
  });
  // A click or playhead drag picks time. Other drags pan by default.
  const controls = $derived(controlsOf(preferences.value, preferences.motion));
  const marks = $derived(plotMarks(plot, subplot, monitor, palette.trace, preferences.contrast === 'high', colorRange));
  const theme = $derived.by(() => {
    const minimum = preferences.contrast === 'high' ? 7 : 4.5;
    const merged = mergeTheme({ base: preferences.theme, background: palette.background, grid: { color: palette.grid },
      padding: plot.error ? 9 : 2, focus: focusOf(preferences.value, palette), text: { color: palette.ticks, ...typography },
      plot: { playhead: palette.text } }, monitor.theme ?? {});
    return { ...merged, contrast: Math.max(minimum, merged.contrast ?? minimum) };
  });
  const scene = $derived<Scene>({
    ease: 0, theme,
    // The dock names what the plot shows; latkit draws no title of its own.
    space: { plot: { ahead: monitor.ahead,
      x: { ...plot.x && { minSpan: leastSpan({ output: plot.x.output, basis: 'value' }) }, ...monitor.x, label: null, grid: monitor.grid },
      y: { ...plot.error && { format: 'scientific', precision: 1 }, ...plot.y && !plot.error && { minSpan: leastSpan({ output: plot.y.output, basis: plot.basis }) }, ...monitor.y, label: null, grid: monitor.grid } } },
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
        listeners.push(attachTraceMenu(live, canvas, row => elements.channel(row)?.element, () => elements.of(selected) ? selected : null,
          (ref, at) => workspace.openMenu(ref, at, 'monitor')),
          live.on('at', at => onseek(at)),
          live.on('hovered', event => { hit = event.hit; onhover(elements.channel(hit?.row ?? null)?.element ?? null); }),
          live.on('selection', ({ rows, trigger }) => {
            if (!trigger || subplot.groups) return;
            const row = rows.find(row => row.data === elements.data && row.ids.length);
            const picked = row ? { data: row.data, table: row.table, id: row.ids[0]! } : null;
            workspace.chooseOnCanvas(elements.channel(picked)?.element ?? null);
            // A point picked on a line of `[x, y]` shows its time.
            if (plot.x && picked && hit?.sample && hit.row.data === picked.data && hit.row.table === picked.table && String(hit.row.id) === String(picked.id)) onseek(hit.sample.at);
          }),
          // A resize or wider value labels move where marks draw; a pan or a zoom moves the times.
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
    return () => { disposed = true; abort.abort(); onhover(null); ondetail(null); onaxis(null); observer.disconnect(); listeners.forEach(off => off()); live?.destroy(); };
  });
  $effect(() => { if (view && view.scene !== scene) view.scene = scene; });
  // Every choice reads the run's one recording and the reference beside it, so only a recording opened again swaps what the view draws.
  $effect(() => { if (view && (sources.length !== view.sources.length || sources.some((source, index) => view!.sources[index] !== source))) view.sources = sources; });
  $effect(() => {
    const live = view, measured = colors, solver = subplot.solver;
    if (!live || !measured || colorRange) return;
    const update = (domains: View['domains']) => {
      const ranges = domains.filter(domain => domain !== null);
      if (ranges.length) measured.set(solver, [Math.min(...ranges.map(r => r[0])), Math.max(...ranges.map(r => r[1]))]);
    };
    const off = live.on('domains', update);
    // A recording whose limits didn't change won't emit a domains event.
    const abort = new AbortController();
    void live.done({ signal: abort.signal }).then(() => { if (!abort.signal.aborted) update(live.domains); }, () => {});
    return () => { abort.abort(); off(); };
  });
  $effect(() => { if (view) view.selection = elements.rows(selected); });
  $effect(() => { if (view) view.hovered = subplot.groups ? null : elements.row(hovered); });
  $effect(() => { if (view) return playhead.attach(view); });
  // Only a command moves the camera: Fit, a new measure, other axes, or a new run.
  $effect(() => {
    const current = view, commanded = camera;
    if (!current || (current === appliedView && commanded === appliedCamera)) return;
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
  notices.watch(() => error ? 'The plot could not be drawn. ' + error : '', () => ({ action: { label: 'Retry plot', run: onretry } }));
  notices.watch(() => invalid ? 'The plot reported a rendering problem. ' + invalid : '');
  // It clears once they are read; Retry reads them at once rather than after latkit's wait, up to a minute.
  notices.watch(() => !error && missing ? 'Some of the plot\'s results could not be read. ' + missing : '',
    () => ({ action: { label: 'Retry', run: () => subplot.source.refresh() } }));
</script>

<div class="plot-canvas">
  <span class="sr-only" id={inspectionId}>{inspection}</span>
  <canvas bind:this={canvas} tabindex={error ? -1 : 0} aria-busy={busy} aria-describedby={inspectionId}
    aria-label={(name ? name + ', ' : '') + (plot.x ? `${yTitle} against ${xTitle}` : `${quantity.label} plot${unit ? ` (${unit})` : ''}, time in seconds`)}></canvas>
  {#if busy}
    <div class="preparing" role="status">{pending ? 'Loading ' + pending : 'Drawing plot'}</div>
  {/if}
</div>

<style>
  .plot-canvas { position: relative; height: 100%; min-height: 0; }
  .preparing { position: absolute; inset: 0; display: grid; place-items: center; padding: var(--spacing-sm);
    text-align: center; text-wrap: balance; overflow-wrap: anywhere; background: var(--color-surface-1);
    color: var(--color-text-2); font: var(--type-compact); }
  canvas { display: block; width: 100%; height: 100%; font: var(--type-caption); }
</style>
