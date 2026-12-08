<script lang="ts">
  import { onMount } from 'svelte';
  import { View, field, type Axis, type Hit, type Scene, type Camera } from 'latkit';
  import type { ElementRef } from '@gridkit/library';
  import type { TimeRange } from '@gridkit/solver';
  import { between, type Coordinates, coordinatesDataset } from './coordinates.svelte.js';
  import type { RunSession } from './run.svelte.js';
  import { attachTraceMenu, type TraceMenu } from './inspection.js';
  import { channelLabel } from './channels.js';
  import { colorDomain, traceScaleKey, traceColorSource, traceColormap, type MonitorOptions } from './plot.js';
  import type { PreferencesState } from '../preferences/state.svelte.js';
  import { leastSpan, measureUnit } from '../domain/measure.js';
  import { sameReference } from '../domain/entries.js';
  import { controlsOf, focusOf, latkit, renderSignal, resolveControls } from '../ui/latkit.js';
  import { themeColors } from '../ui/color.js';
  import { errorMessage } from '../ui/errors.js';
  import { watchNotice } from '../ui/toasts.svelte.js';

  let { data, run, monitor, preferences, selected, hovered, onhover, onselect, onmenu, ondetail, onretry }: {
    data: Coordinates; run: RunSession; monitor: MonitorOptions; preferences: PreferencesState;
    selected: ElementRef | null; hovered: ElementRef | null;
    onmenu: TraceMenu;
    onhover: (ref: ElementRef | null) => void; onselect: (ref: ElementRef | null) => void;
    ondetail: (detail: { label: string; value: string; at: string } | null) => void; onretry: () => void;
  } = $props();
  let canvas: HTMLCanvasElement, width = $state(1), height = $state(1), live = $state.raw<View>();
  let hit = $state.raw<Hit | null>(null), error = $state(''), ready = $state(false);
  type PlaneCamera = Extract<Camera, { zoom: number }>;
  const home: PlaneCamera = { center: [0, 0], zoom: 0, pitch: 0, bearing: 0 };
  let camera = $state.raw(home);
  const format = (n: number) => Number(n.toPrecision(5)).toString();
  function range(fixed: TimeRange | null | undefined, extent: TimeRange | undefined, minimum: number | null): TimeRange {
    if (fixed || !extent) return fixed ?? [0, 1];
    const [a, b] = extent, pad = Math.max((b - a) * .05, ((minimum ?? 0) - (b - a)) / 2, Math.max(1, Math.abs(a)) * 1e-9);
    return [a - pad, b + pad];
  }
  const xRange = $derived(monitor.xRange?.[traceScaleKey(data.x, 'value')]);
  const yRange = $derived(monitor.yRange?.[traceScaleKey(data.y, run.basis)]);
  const x = $derived(range(xRange, data.extent?.x, monitor.x?.minSpan ?? (data.x ? leastSpan({ output: data.x.output, basis: 'value' }) : 0)));
  const y = $derived(range(yRange, data.extent?.y, monitor.y?.minSpan ?? (data.y ? leastSpan({ output: data.y.output, basis: run.basis }) : 0)));
  const xUnit = $derived(data.x?.unit ?? 's'), yUnit = $derived(data.y ? measureUnit(data.y.unit, run.basis) : 's');
  const title = (name: string, unit: string) => unit ? name + ' (' + unit + ')' : name;
  const xLabel = $derived(monitor.x?.label ?? title(data.x?.output ?? 'Time', xUnit));
  const yLabel = $derived(monitor.y?.label ?? title(data.y?.output ?? 'Time', yUnit));
  const sx = $derived(width / (x[1] - x[0])), sy = $derived(height / (y[1] - y[0]));
  const cx = $derived((x[0] + x[1]) / 2), cy = $derived((y[0] + y[1]) / 2);
  const palette = $derived.by(() => {
    void preferences.theme; void preferences.contrast;
    return themeColors({ background: '--color-surface-1', trace: '--color-primary-text', hover: '--color-graph-hover', selected: '--color-graph-selection' });
  });
  const seriesOf = (ref: ElementRef | null) => data.channels.findIndex(channel => sameReference(channel.element, ref));
  const scene = $derived.by<Scene>(() => {
    const position = [field('x').sub(cx).mul(sx), field('y').sub(cy).mul(sy)] as [ReturnType<typeof field>, ReturnType<typeof field>];
    const source = traceColorSource(monitor.colorBy, data.x, data.y, data.color, run.basis);
    const map = traceColormap(monitor, palette.trace, source);
    const channel = data.color ? 'color' : source?.time ? 'time' : monitor.colorBy === 'x' ? 'x' : 'y';
    const extent = channel === 'time' ? run.timeline : data.extent?.[channel];
    const color = source ? { colormap: map, value: '$' + channel, ...colorDomain(monitor.colorScales?.[source.key], extent) }
      : { colormap: map, value: '$series' };
    const emphasis = field('series').eq(seriesOf(selected)).or(field('series').eq(seriesOf(hovered)));
    const controls = resolveControls(controlsOf(preferences.value, preferences.motion), monitor.controls, preferences.motion === 'reduce', true);
    const width = preferences.contrast === 'high' ? Math.max(2.5, monitor.width) : monitor.width;
    return { space: { plane: { grid: 'off' } }, ease: 0, ...monitor.title !== undefined && { title: monitor.title },
      theme: { ...monitor.theme, background: palette.background, focus: focusOf(preferences.value, palette),
        ...source && { edge: { ...monitor.theme?.edge, color: null } } },
      controls,
      marks: [
        { vertices: [coordinatesDataset, 'samples'], position, marker: 'none', pick: false, ...source && { color } },
        { edges: [coordinatesDataset, 'segments'], ends: ['a', 'b'], ...!source && { color }, width: emphasis.mul(2).add(width),
          ...monitor.glow && { glow: monitor.glow } },
        { vertices: [coordinatesDataset, 'cursor'], position, color, radius: emphasis.mul(2).add(3.5) },
      ] };
  });
  const indexOf = (h: Hit) => Number(h.row.id) % data.channels.length;
  function sample(h: Hit) {
    if (data.tooLarge) return null;
    if (h.row.table === 'cursor') return data.at(Number(h.row.id), run.playhead.time);
    const id = Number(h.row.id), a = data.point(id - data.channels.length), b = data.point(id);
    const dx = (b.x - a.x) * sx, dy = (b.y - a.y) * sy;
    const fraction = Math.min(1, Math.max(0, ((h.position[0] - (a.x - cx) * sx) * dx + (h.position[1] - (a.y - cy) * sy) * dy) / (dx * dx + dy * dy || 1)));
    return between(a, b, fraction);
  }
  const labelOf = (i: number) => {
    const c = data.channels[i];
    return c ? channelLabel(c) : '';
  };
  $effect(() => {
    const i = seriesOf(hovered);
    const point = hit && indexOf(hit) === i ? sample(hit) : null;
    const values: string[] = [];
    if (point) {
      values.push(title(data.x?.output ?? 'Time', xUnit) + ' ' + format(point.x), title(data.y?.output ?? 'Time', yUnit) + ' ' + format(point.y));
      if (data.color && data.color !== data.x && (data.color !== data.y || run.basis !== 'value')) {
        const value = point.c !== undefined && Number.isFinite(point.c) ? format(point.c) : '—';
        values.push(title(data.color.output, data.color.unit) + ' ' + value);
      }
    }
    ondetail(i < 0 ? null : { label: labelOf(i), value: values.join(', '), at: point ? point.t.toFixed(3) + ' s' : '' });
  });
  onMount(() => {
    const abort = new AbortController(), signal = renderSignal(abort.signal);
    let view: View | undefined, detach: (() => void) | undefined;
    void (async () => {
      const gpu = await latkit(signal);
      signal.throwIfAborted();
      view = await View.create(canvas, scene, { gpu, signal, sources: [data.source], camera: home });
      if (signal.aborted) { view.destroy(); return; }
      live = view;
      detach = run.playhead.attach(view);
      attachTraceMenu(view, canvas, row => row.data === coordinatesDataset && (row.table === 'cursor' || row.table === 'segments')
        ? data.channels[Number(row.id) % data.channels.length]?.element : undefined, () => seriesOf(selected) >= 0 ? selected : null, onmenu);
      view.on('camera', next => { if ('zoom' in next) camera = next; });
      view.on('hovered', event => { hit = event.hit; onhover(hit ? data.channels[indexOf(hit)]!.element : null); });
      view.on('selection', ({ rows, trigger }) => {
        if (!trigger) return;
        const id = rows.find(row => row.ids.length)?.ids[0];
        onselect(id === undefined ? null : data.channels[Number(id) % data.channels.length]!.element);
        const point = hit && hit.row.id === id && hit.row.table !== 'cursor' ? sample(hit) : null;
        if (point) run.seek(point.t);
      });
      view.on('error', failure => { error = failure.message; });
      view.on('failures', failures => { error = failures.map(f => f.message).join('. '); });
      const rendered = () => { ready ||= (view?.stats.frames ?? 0) > 0; };
      view.on('waiting', rendered);
      rendered();
    })().catch(cause => { if (!signal.aborted) error = errorMessage(cause); });
    return () => { abort.abort(); detach?.(); view?.destroy(); onhover(null); ondetail(null); };
  });
  $effect(() => { if (live) live.scene = scene; });
  $effect(() => { void data.fitRequest; void xRange; void yRange; if (live) { live.camera = home; camera = home; } });
  watchNotice(() => error ? 'The plot could not be drawn. ' + error : '', () => ({ action: { label: 'Retry plot', run: onretry } }));
  const inspection = $props.id();
  function ticks(axis: Axis | undefined, center: number, span: number) {
    if (axis?.hidden || !Number.isFinite(span) || span <= 0) return [];
    const low = center - span / 2;
    const values = axis?.ticks ?? [low, center, low + span];
    return values.flatMap(tick => {
      const [value, custom] = typeof tick === 'number' ? [tick, null] : tick;
      const fraction = (value - low) / span;
      if (fraction < -1e-8 || fraction > 1 + 1e-8) return [];
      const style = axis?.format ?? 'auto', precision = axis?.precision ?? undefined;
      const label = custom ?? (style === 'auto' ? format(value) : new Intl.NumberFormat(undefined, {
        notation: style === 'fixed' ? 'standard' : style, maximumFractionDigits: precision ?? 3, minimumFractionDigits: precision ?? 0,
      }).format(value));
      return [{ value, fraction, label }];
    });
  }
  const xTicks = $derived(ticks(monitor.x, cx + camera.center[0] / sx, (x[1] - x[0]) / 2 ** camera.zoom));
  const yTicks = $derived(ticks(monitor.y, cy + camera.center[1] / sy, (y[1] - y[0]) / 2 ** camera.zoom));
  export function focus() { canvas.focus({ preventScroll: true }); }
</script>

<div class="coordinate-plot">
  <span class="sr-only" id={inspection}>{[selected && 'Selected: ' + labelOf(seriesOf(selected)), hovered && 'Hovered: ' + labelOf(seriesOf(hovered))].filter(Boolean).join('. ')}</span>
  <div class="area" bind:clientWidth={width} bind:clientHeight={height}>
    <canvas bind:this={canvas} tabindex="0" aria-busy={!ready || data.through === undefined}
      aria-label={yLabel + ' against ' + xLabel} aria-describedby={inspection}></canvas>
    {#each xTicks as tick, i (i)}
      <span class="xtick" style:left={tick.fraction * 100 + '%'}>{tick.label}{i === xTicks.length - 1 ? monitor.x?.unit ?? '' : ''}</span>
      {#if monitor.x?.grid !== false}<i class="xgrid" style:left={tick.fraction * 100 + '%'}></i>{/if}
    {/each}
    {#each yTicks as tick, i (i)}
      <span class="ytick" style:bottom={tick.fraction * 100 + '%'}>{tick.label}{i === yTicks.length - 1 ? monitor.y?.unit ?? '' : ''}</span>
      {#if monitor.y?.grid !== false}<i class="ygrid" style:bottom={tick.fraction * 100 + '%'}></i>{/if}
    {/each}
  </div>
  {#if !monitor.x?.hidden}<span class="xlabel">{xLabel}</span>{/if}
  {#if !monitor.y?.hidden}<span class="ylabel">{yLabel}</span>{/if}
</div>

<style>
  .coordinate-plot { flex: 1; min-height: 0; position: relative; color: var(--color-text-2); font: var(--type-caption); }
  .area { position: absolute; inset: 10px 22px 34px 62px; border-left: 1px solid var(--color-divider); border-bottom: 1px solid var(--color-divider); }
  canvas { width: 100%; height: 100%; display: block; }
  .xtick, .ytick, .xlabel, .ylabel { position: absolute; pointer-events: none; white-space: nowrap; }
  .xtick { top: 100%; transform: translateX(-50%); }
  .ytick { right: calc(100% + 4px); transform: translateY(50%); }
  .xgrid, .ygrid { position: absolute; pointer-events: none; background: var(--color-divider); opacity: .5; }
  .xgrid { top: 0; bottom: 0; width: 1px; }
  .ygrid { left: 0; right: 0; height: 1px; }
  .xlabel { bottom: 0; left: 50%; transform: translateX(-50%); }
  .ylabel { top: 50%; left: 2px; writing-mode: vertical-rl; transform: translateY(-50%) rotate(180deg); }
</style>
