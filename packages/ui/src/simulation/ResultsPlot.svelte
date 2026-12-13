<script lang="ts">
  import {
    bandField, channelLabel, colorDomain, controlsOf, derivedOutput, errorMessage, focusOf, frequencyOffset, leastSpan, measuredOutput,
    measureUnit, mergeTheme, PlotElements, renderSignal, resolveControls, runDataset, sameReference, tablesOf,
    traceColormap, traceColorSource, type Basis, type Playhead, type PlotAxis,
    type PlotData, type PlotViewport, type Quantity,
  } from '@gridkit/workspace';
  import { onMount } from 'svelte';
  import type { ElementRef } from '@gridkit/library';
  import { attachTraceMenu } from './trace-menu.js';
  import { getSession, getWorkspace } from '../context.js';
  import { coordinate, field, View, type Camera, type Expr, type Hit, type Lines, type Mark, type Scene } from 'latkit';
  import { latkit } from '../ui/latkit.js';
  import { themeColors } from '../ui/theme.js';

  let { plot, pending, opening, playhead, onseek, onviewport, onaxis, oncolors, colorAt, onretry, ondetail }: {
    ondetail: (detail: { label: string; value: string; at: string } | null) => void;
    pending: string | null;
    plot: PlotData; playhead: Playhead;
    /** Where the view opens: where gestures last left the camera. */
    opening: PlotViewport;
    /** Draws the plot again in a new view, once this one cannot draw. */
    onretry: () => void;
    /** The time picked on the plot or by dragging the playhead. */
    onseek: (time: number) => void;
    /** The camera a gesture left. */
    onviewport: (viewport: PlotViewport) => void;
    /** Where the time axis is drawn, whenever it moves: a resize, a zoom, or wider value labels. A plot of `[x, y]` has none. */
    onaxis: (axis: PlotAxis) => void;
    /** The ends the traces' colors map through, as the view reports them. */
    oncolors: (ends: [number, number] | null) => void;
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
  let reported: PlotAxis | undefined;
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
    const camera = live.camera, [left, , width] = live.area;
    if (plot.x || !width || !('x' in camera)) return;
    const [from, to] = camera.x, right = canvas.clientWidth - left - width;
    if (reported?.from === from && reported.to === to && reported.left === left && reported.right === right) return;
    onaxis(reported = { left, right, from, to });
  }
  let appliedView: View | undefined;
  let appliedCamera: PlotViewport | undefined;
  export function focus() { canvas.focus({ preventScroll: true }); }
  // The network draws the same two sources, so both views share the pages latkit decoded. Each changes only when what is drawn
  // does, so a new camera re-derives nothing.
  const sources = $derived([plot.source, plot.from]), camera = $derived(plot.camera);
  const quantity = $derived(plot.y ?? plot.x!);
  const unit = $derived(measureUnit(quantity.unit, plot.basis));
  const display = (output: string) => derivedOutput(output)?.label ?? output;
  const title = (name: string, unit: string) => unit ? `${display(name)} (${unit})` : display(name);
  const xTitle = $derived(plot.x ? title(plot.x.output, plot.x.unit) : title('Time', 's')), yTitle = $derived(plot.y ? title(plot.y.output, unit) : title('Time', 's'));
  const tables = $derived(plot.tables), groups = $derived(plot.groups);
  const elements = $derived(new PlotElements(tables, quantity, groups));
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
    colorAt(drawn, ref, nearest, abort.signal).then(value => { if (!abort.signal.aborted) colorValue = value; }, () => {});
    return () => abort.abort();
  });
  const numbers = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 6 });
  const reading = (name: string, value: number, unit: string) => [name, numbers.format(value), unit].filter(Boolean).join(' ');
  const value = $derived(!hit || !sample ? '' : [
    plot.x && sample.across !== undefined ? reading(display(plot.x.output), sample.across, plot.x.unit) : '',
    plot.y ? reading(plot.x ? display(quantity.output) : '', sample.value, unit) : '',
    extra && colorValue !== null ? reading(display(extra.output), colorValue, extra.unit) : '',
  ].filter(Boolean).join(', '));
  $effect(() => ondetail(group || hoveredChannel ? { label: group ? group.label + (hit?.mark === 'mean' ? ' (mean)' : hit?.mark === 'least' ? ' (minimum)' : ' (maximum)') : channelLabel(hoveredChannel!),
    value, at: sample ? sample.at.toFixed(3) + ' s' : '' } : null));
  const palette = $derived.by(() => {
    void preferences.theme; void preferences.contrast;
    return themeColors({ background: '--color-surface-1', grid: '--color-graph-grid', text: '--color-text-1', ticks: '--color-text-3',
      hover: '--color-graph-hover', selected: '--color-graph-selection', trace: '--color-primary-text' });
  });
  // A click or playhead drag picks time. Other drags pan by default.
  const controls = $derived(controlsOf(preferences.value, preferences.motion));
  const marks = $derived.by<Mark[]>(() => {
    const { x, y: vertical, color: signal, basis, reference } = plot;
    const source = traceColorSource(monitor.colorBy, x, vertical, signal, basis);
    const ramp = traceColormap(monitor, palette.trace, source);
    const domain = colorDomain((source && monitor.colorScales?.[source.key]) ?? undefined, source?.time ? plot.timeline : undefined);
    // A colormap colors each sample: time by each sample's own, a value by its own, blended between samples.
    const colorOf = (value: Expr | null) => !source ? { colormap: ramp, value: '$series' } : value ? { colormap: ramp, value, ...domain } : null;
    const stroke = { width: preferences.contrast === 'high' ? Math.max(2.5, monitor.width) : monitor.width, ...monitor.glow && { glow: monitor.glow } };
    const offset = vertical && basis === 'value' ? frequencyOffset(vertical.output, plot.baseHz) : 0;
    if (plot.groups) {
      // A group's band is a field of its table for the measure shown, as the run's results worker measured it.
      const band = (part: Parameters<typeof bandField>[0]) => bandField(part, basis, reference);
      const shifted = (name: string) => offset ? field(name).add(offset) : field(name);
      const mean = shifted(band('mean')), greatest = shifted(band('greatest'));
      const lines = (trace: Expr): Lines => ({ lines: [runDataset, plot.tables[0]!], trace, interpolation: monitor.interpolation,
        color: colorOf(source?.time ? coordinate() : trace), ...stroke });
      const edge = stroke.width * 0.5;
      return [{ ...lines(greatest), width: edge, name: 'greatest', fill: band('least') },
        { ...lines(shifted(band('least'))), width: edge, name: 'least' }, { ...lines(mean), name: 'mean' }];
    }
    // Each element is a row of its case table: its output as recorded, measured from its value at the reference beside it.
    const colored = signal && tablesOf(signal);
    return plot.tables.flatMap((table): Mark[] => {
      const read = (q: Quantity, measure: Basis) => measuredOutput({ output: q.output, basis: measure }, { table, baseHz: plot.baseHz }, 'plot');
      const y = vertical ? read(vertical, basis) : coordinate(), across = x && read(x, 'value');
      // A table that records none of the color quantity draws its lines in the theme's color.
      const color = colorOf(signal ? colored!.includes(table) ? read(signal, 'value') : null
        : source?.time ? coordinate() : across && monitor.colorBy === 'x' ? across : y);
      // A baseline fill reaches zero of a value. latkit draws a fill at its trace's offset, so a change or a percent, measured from
      // each row's own reference, has none.
      if (!across) return [{ lines: [runDataset, table], trace: y, interpolation: monitor.interpolation, color, ...stroke,
        ...monitor.fill === 'baseline' && basis === 'value' && { fill: -offset } } satisfies Lines];
      if (!vertical) return [{ lines: [runDataset, table], trace: [across, y], color, ...stroke } satisfies Lines];
      // A line of `[x, y]` runs straight through every sample; a vertex marks where each element is at the time shown.
      return [{ lines: [runDataset, table], trace: [across, y], color, ...stroke } satisfies Lines,
        { vertices: [runDataset, table], position: [across, y], color, radius: 3.5 }];
    });
  });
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
      x: { ...plot.x && { minSpan: leastSpan({ output: plot.x.output, basis: 'value' }) }, ...monitor.x, label: null, grid: monitor.grid },
      y: { ...plot.y && { minSpan: leastSpan({ output: plot.y.output, basis: plot.basis }) }, ...monitor.y, label: null, grid: monitor.grid } } },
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
            if (!trigger || plot.groups) return;
            const row = rows.find(row => row.data === runDataset && plot.tables.includes(row.table) && row.ids.length);
            const picked = row ? { data: row.data, table: row.table, id: row.ids[0]! } : null;
            workspace.chooseOnCanvas(elements.channel(picked)?.element ?? null);
            // A point picked on a line of `[x, y]` shows its time.
            if (plot.x && picked && hit?.sample && hit.row.table === picked.table && String(hit.row.id) === String(picked.id)) onseek(hit.sample.at);
          }),
          // Latkit shares whole-run domains across matching traces. Bands draw three distinct fields.
          live.on('domains', domains => {
            const ranges = domains.filter(domain => domain !== null);
            oncolors(groups && ranges.length ? [Math.min(...ranges.map(range => range[0])), Math.max(...ranges.map(range => range[1]))] :
              ranges[0] ?? null);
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
              if (root === runDataset || failure.path === runDataset || failure.code === 'io') reads.push(failure.reason);
              else settings.push(failure.message);
            }
            missing = reads.join('. '); invalid = settings.join('. ');
          }),
          live.on('error', failure => { error = failure.message; }));
        view = live;
      } catch (cause) { if (!disposed) error = errorMessage(cause); }
    })();
    return () => { disposed = true; abort.abort(); onhover(null); ondetail(null); oncolors(null); observer.disconnect(); listeners.forEach(off => off()); live?.destroy(); };
  });
  $effect(() => { if (view && view.scene !== scene) view.scene = scene; });
  // Every choice reads the run's one recording and the reference beside it, so only a recording opened again swaps what the view draws.
  $effect(() => { if (view && sources.some((source, index) => view!.sources[index] !== source)) view.sources = sources; });
  $effect(() => { if (view) view.selection = elements.rows(selected); });
  $effect(() => { if (view) view.hovered = plot.groups ? null : elements.row(hovered); });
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
    () => ({ action: { label: 'Retry', run: () => plot.source.refresh() } }));
</script>

<div class="plot-canvas">
  <span class="sr-only" id={inspectionId}>{inspection}</span>
  <canvas bind:this={canvas} tabindex={error ? -1 : 0} aria-busy={busy} aria-describedby={inspectionId}
    aria-label={plot.x ? `${yTitle} against ${xTitle}` : `${quantity.label} plot${unit ? ` (${unit})` : ''}, time in seconds`}></canvas>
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
