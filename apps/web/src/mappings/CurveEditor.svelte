<script lang="ts">
  import { onDestroy, tick, type Snippet } from 'svelte';
  import { curveValue, extentOf, fixedExtent, outputExtent, reframe, rescaleOutputs, signalExtent, type MenuGroups, type Anchor, type Curve, type Extent, type ScaledMapping } from 'workspace';

  import MappingPopover from './MappingPopover.svelte';
  import Menu from '../ui/Menu.svelte';
  import RangeFields from '../ui/RangeFields.svelte';
  import OptionsMenu from '../ui/OptionsMenu.svelte';

  let { row, signal, palette, gradient, curve, bounds, baseHz, onchange }: {
    row: ScaledMapping; signal: Snippet; palette: Snippet | undefined; gradient: string | undefined;
    curve: Curve; bounds: Extent | null; baseHz: number; onchange: (curve: Curve) => void;
  } = $props();
  const { unit, recorded, constraint } = $derived(row.scale);
  const axis = $derived(row.path === 'x');
  const monitor = $derived(typeof row.source === 'string' || 'channels' in row.source);
  const percent = $derived(!!palette || constraint === 'fraction');
  const suffix = $derived(percent ? '%' : row.path === 'bearing' ? '°' : /radius|width|size|offset/.test(row.path) ? 'px' : '');
  const inputs = $derived(curve.domain === 'fixed' ? extentOf(curve) : signalExtent(bounds, curve.center));
  let previous: Extent | undefined;
  let center: number | null = null;
  let context = $state.raw<{ at: { x: number; y: number }; groups: MenuGroups }>();
  let moved = false;
  let plot: HTMLDivElement;
  let selected = $state(0);
  let drag = $state.raw<{ pointer: number; start: Anchor; pos: Anchor; x: Extent; y: Extent; width: number; height: number }>();
  let frame = 0;
  let pending: Curve | undefined;
  onDestroy(() => cancelAnimationFrame(frame));

  const points = $derived(curve.anchors);
  const fixed = $derived(curve.domain === 'fixed');
  const x = $derived(drag?.x ?? extentOf(curve));
  const range = $derived(outputExtent(curve));
  // Keep the grid steady while moving a point inward. Extend it when a point moves outside.
  let viewport = $state.raw<Extent>();
  const y = $derived.by((): Extent => {
    if (drag) return drag.y;
    if (palette || axis) return [0, 1];
    const frame = viewport ?? (range[0] === range[1] ? row.range : range);
    return [Math.min(range[0], frame[0]), Math.max(range[1], frame[1])];
  });
  const span = ([a, b]: Extent) => b - a;
  const position = (v: number, axis: Extent) => (v - axis[0]) / span(axis);
  const display = (v: number) => String(Number(v.toPrecision(6)));
  const input = (v: number) => fixed ? display(v) : inputs ? display(inputs[0] + v * span(inputs)) : '';
  const output = (v: number) => display(percent ? v * 100 : v);
  const factor = $derived(percent ? 100 : 1);
  function setRange([low, high]: Extent) {
    viewport = undefined;
    onchange(rescaleOutputs(curve, [low / factor, high / factor]));
  }
  const readout = ([a, b]: Anchor) => (inputs ? input(a) + (unit ? ' ' + unit : '') + ' → ' : '') + output(b) + suffix;
  const interpolation = $derived<MenuGroups>([{ label: 'Interpolation', items: [
    { label: 'Linear', checked: curve.interpolation === 'linear', run: () => onchange({ ...curve, interpolation: 'linear' }) },
    { label: 'Smooth', checked: curve.interpolation === 'pchip', run: () => onchange({ ...curve, interpolation: 'pchip' }) },
  ] }]);
  const path = $derived.by(() => {
    const samples = Array.from({ length: 161 }, (_, i) => x[0] + span(x) * i / 160);
    samples.push(...points.map(p => p[0]));
    return samples.sort((a, b) => a - b).map((v, i) =>
      (i ? 'L' : 'M') + position(v, x) * 100 + ',' + (1 - position(curveValue(curve, v), y)) * 100).join(' ');
  });

  function extents(choice: string) {
    if (choice === 'fixed') {
      if (curve.domain === 'fixed') return;
      center = curve.center;
      onchange(reframe(curve, previous ?? fixedExtent(row.scale, bounds, baseHz), null));
    } else {
      if (curve.domain === 'fixed') previous = extentOf(curve);
      onchange(reframe(curve, choice === 'all' ? 'all' : 'shown', curve.domain === 'fixed' ? center : curve.center));
    }
  }
  async function focusPoint(i: number) {
    selected = i;
    await tick();
    plot?.querySelectorAll<HTMLButtonElement>('.point')[i]?.focus({ preventScroll: true });
  }
  function add(at?: number) {
    // Keyboard activation adds a point halfway across the widest interval.
    let i = 1;
    if (at === undefined) {
      for (let j = 2; j < points.length; j++) {
        if (points[j]![0] - points[j - 1]![0] > points[i]![0] - points[i - 1]![0]) i = j;
      }
      at = (points[i - 1]![0] + points[i]![0]) / 2;
    } else i = points.findIndex(p => p[0] >= at!);
    if (i <= 0 || at <= points[i - 1]![0] || at >= points[i]![0]) return;
    onchange({ ...curve, anchors: points.toSpliced(i, 0, [at, curveValue(curve, at)]) });
    void focusPoint(i);
  }
  function remove(i: number) {
    if (i <= 0 || i >= points.length - 1 || drag) return;
    onchange({ ...curve, anchors: points.toSpliced(i, 1) });
    void focusPoint(i - 1);
  }

  function pointMenu(event: MouseEvent | KeyboardEvent, index = -1) {
    if (axis) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.type === 'click' && event.detail && moved && index >= 0) return;
    const keyboard = event instanceof KeyboardEvent || event.type === 'click' && !event.detail;
    const button = event.currentTarget as HTMLButtonElement;
    const box = button.getBoundingClientRect();
    const at = keyboard ? { x: box.left + box.width / 2, y: box.top + box.height / 2 }
      : { x: event.clientX, y: event.clientY };
    const value = index < 0 && !keyboard ? x[0] + span(x) * (at.x - box.left) / box.width : undefined;
    if (index >= 0) selected = index;
    button.focus({ preventScroll: true });
    context = { at, groups: [[
      { label: 'Add point', icon: 'add', run: () => add(value) },
      { label: 'Remove point', icon: 'remove', disabled: index <= 0 || index >= points.length - 1, run: () => remove(index) },
    ]] };
  }
  function contextKey(event: KeyboardEvent, i = -1) {
    if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') pointMenu(event, i);
  }

  function move(i: number, a: number, b: number) {
    const gap = span(x) / 1000;
    const lo = points[i - 1], hi = points[i + 1];
    if (!fixed && (!lo || !hi)) a = points[i]![0];
    if (lo) a = Math.max(a, lo[0] + gap);
    if (hi) a = Math.min(a, hi[0] - gap);
    if (axis) b = points[i]![1];
    if (percent || constraint === 'nonnegative') b = Math.max(0, b);
    if (percent) b = Math.min(1, b);
    const anchor: Anchor = [Number(a.toPrecision(12)), Number(b.toPrecision(12))];
    if (lo && anchor[0] <= lo[0] || hi && anchor[0] >= hi[0]) return;
    if (!palette && !axis) viewport = y;
    const next = { ...curve, anchors: points.with(i, anchor) };
    if (!drag) onchange(next);
    else {
      pending = next;
      if (!frame) frame = requestAnimationFrame(flush);
    }
  }
  function flush() {
    frame = 0;
    if (pending) onchange(pending);
    pending = undefined;
  }
  function start(event: PointerEvent & { currentTarget: HTMLButtonElement }, i: number) {
    if (drag || event.button !== 0 || axis && !fixed) return;
    moved = false;
    selected = i;
    event.currentTarget.setPointerCapture(event.pointerId);
    const { width, height } = plot.getBoundingClientRect();
    drag = { pointer: event.pointerId, start: points[i]!, pos: [event.clientX, event.clientY], width, height, x, y };
  }
  function slide(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointer) return;
    const { start, pos, width, height } = drag;
    if (!moved && Math.hypot(event.clientX - pos[0], event.clientY - pos[1]) < 3) return;
    moved = true;
    const steps = event.shiftKey ? 1000 : 200;
    const delta = (pixels: number, size: number) => Math.round(pixels / size * steps) / steps;
    move(selected, start[0] + delta(event.clientX - pos[0], width) * span(x),
      start[1] + delta(pos[1] - event.clientY, height) * span(y));
  }
  function finish(event: PointerEvent) {
    if (drag?.pointer !== event.pointerId) return;
    cancelAnimationFrame(frame);
    flush();
    drag = undefined;
  }
  function adjust(event: KeyboardEvent, i: number) {
    if (drag) return;
    contextKey(event, i);
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); remove(i); return; }
    const dx = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
    const dy = Number(event.key === 'ArrowUp') - Number(event.key === 'ArrowDown');
    if (!dx && (!dy || axis)) return;
    event.preventDefault();
    const step = event.shiftKey ? 0.001 : 0.01;
    move(i, points[i]![0] + dx * span(x) * step, points[i]![1] + dy * span(y) * step);
  }
</script>

{#snippet configure()}
  <MappingPopover label="Configure" icon="settings">
    <div class="axis">
      <label>Extents
        <select aria-label="Extents" value={curve.domain} onchange={event => extents(event.currentTarget.value)}>
          {#if recorded || monitor}<option value="all">Whole simulation</option>{/if}
          {#if !monitor}<option value="shown">{recorded ? 'Each time step' : 'Whole case'}</option>{/if}
          <option value="fixed">Fixed</option>
        </select>
      </label>
      {#if curve.domain === 'fixed' && !axis}
        <RangeFields range={extentOf(curve)} {unit} onchange={range => onchange(reframe(curve, range, null))} />
      {:else if curve.domain !== 'fixed' && !axis && row.source !== 'time'}
        <label>Center
          <span class="c-field">
            <input type="number" step="any" placeholder="Auto" aria-label="Center" value={curve.center ?? ''} onchange={event => {
              const value = event.currentTarget.valueAsNumber;
              onchange({ ...curve, center: Number.isFinite(value) ? value : null });
            }} />
            {#if unit}<span class="c-field__suffix">{unit}</span>{/if}
          </span>
        </label>
      {/if}
    </div>
  </MappingPopover>
{/snippet}

{#snippet outputRange()}
  {#if axis}
    <RangeFields range={inputs} {unit} onchange={range => onchange(reframe(curve, range, null))} />
  {:else}
    <RangeFields range={[range[0] * factor, range[1] * factor]} unit={suffix}
      min={constraint ? 0 : undefined} max={percent ? 100 : undefined} onchange={setRange} />
  {/if}
{/snippet}

{#snippet field(control: Snippet, action: Snippet)}
  <div class="field">
    <div class="control">{@render control()}</div>
    <div class="action">{@render action()}</div>
  </div>
{/snippet}

{#snippet options()}
  {#if !axis}<OptionsMenu label="Curve options" groups={interpolation} />{/if}
{/snippet}

<div class="editor" role="group" aria-label="Mapping curve">
  <div class={['chart', { color: gradient !== undefined }]}>
    {@render field(palette ?? outputRange, options)}
    <strong class="ylabel">{row.label}{suffix ? ' (' + suffix + ')' : ''}</strong>
    <div class="plot" {@attach node => { plot = node; }}>
      {#if gradient}
        <span class="c-ramp" aria-hidden="true" style:background-image={gradient}></span>
      {/if}
      <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
        <path class="grid" d="M25 0V100M50 0V100M75 0V100M0 25H100M0 50H100M0 75H100" />
        {#if y[0] < 0}<path class="zero" d={'M0 ' + y[1] / span(y) * 100 + 'H100'} />{/if}
        <path d={path} />
      </svg>
      {#each [0, 0.5, 1] as at (at)}
        <span class="ytick" style:bottom={at * 100 + '%'}>{output(y[0] + at * span(y))}</span>
        {#if inputs && (inputs[0] !== inputs[1] || at === 0.5)}
          <span class="xtick" style:left={at * 100 + '%'} style:transform={'translateX(-' + at * 100 + '%)'}>{input(x[0] + at * span(x))}</span>
        {/if}
      {/each}
      {#if !inputs}<span class="xtick unavailable">No samples</span>{/if}
      <button class="surface" type="button" aria-label="Mapping plot" disabled={axis} aria-haspopup={axis ? undefined : 'menu'} onkeydown={event => contextKey(event)}
        onclick={event => pointMenu(event)} oncontextmenu={event => pointMenu(event)}></button>
      {#each points as point, i (i)}
        <button type="button" class="point" aria-label={'Point ' + (i + 1) + ', ' + readout(point)} aria-pressed={selected === i}
          aria-keyshortcuts={axis ? 'ArrowLeft ArrowRight' : 'ArrowUp ArrowDown ArrowLeft ArrowRight'} disabled={axis && !fixed}
          title={axis && !fixed ? 'Set fixed extents to move the endpoints' : 'Arrow keys to move, Shift for fine steps'}
          style:left={Math.max(0, Math.min(1, position(point[0], x))) * 100 + '%'}
          style:bottom={Math.max(0, Math.min(1, position(point[1], y))) * 100 + '%'}
          aria-haspopup={axis ? undefined : 'menu'} onfocus={() => selected = i} onclick={event => pointMenu(event, i)}
          oncontextmenu={event => pointMenu(event, i)} onkeydown={event => adjust(event, i)}
          onpointerdown={event => start(event, i)} onpointermove={slide} onlostpointercapture={finish}></button>
      {/each}
    </div>
    {@render field(signal, configure)}
  </div>
  {#if context}
    <Menu label="Curve points" at={context.at} groups={context.groups} onclose={() => context = undefined} />
  {/if}
</div>

<style>
  .editor { container-type: inline-size; font-variant-numeric: tabular-nums; }
  .chart {
    --plot-inset: 14px;
    --gutter: calc(var(--control-height) + var(--spacing-xs) - var(--plot-inset));
    display: grid;
    grid-template-columns: auto 60px minmax(0, 1fr) var(--plot-inset);
    grid-template-rows: auto var(--spacing-lg) auto 36px auto;
  }
  .field { grid-column: 3; display: grid; align-items: end;
    grid-template-columns: minmax(0, 1fr) min(14rem, 100% - 2 * var(--gutter)) minmax(0, 1fr); }
  .field:first-child { grid-row: 1; }
  .field:last-child { grid-row: 5; }
  .control { grid-column: 2; grid-row: 1 / span 2; display: grid; grid-template-rows: subgrid; min-width: 0; }
  .action { grid-area: 1 / 3; padding-inline-start: var(--spacing-xs); }
  .plot { grid-area: 3 / 3; }
  .ylabel { grid-area: 3 / 1; writing-mode: vertical-rl; rotate: 180deg; text-align: center; font: var(--type-label); white-space: nowrap; }
  .plot { position: relative; height: clamp(136px, min(38cqh, 58cqw), 300px); background: var(--color-surface-1); }
  .plot .c-ramp { position: absolute; inset-block: 0; right: calc(100% + 14px); width: 10px; height: auto; }
  .color .ytick { right: calc(100% + 30px); }
  svg, .surface { position: absolute; inset: 0; width: 100%; height: 100%; }
  path { stroke: var(--color-primary-text); stroke-width: 2; vector-effect: non-scaling-stroke; fill: none; }
  svg { outline: 1px solid var(--color-border); }
  .grid, .zero { stroke: var(--color-border); stroke-width: 1; }
  .zero { stroke: var(--color-text-3); }
  .surface, .point { padding: 0; min-height: 0; border: 0; cursor: crosshair; background: transparent !important; }
  .point { position: absolute; transform: translate(-50%, 50%); width: 24px; height: 24px; cursor: grab; touch-action: none; }
  .point::before { content: ''; display: block; margin: auto; width: 10px; height: 10px; border-radius: 50%;
    border: 2px solid var(--color-primary-text); background: var(--color-surface-1); }
  .point[aria-pressed="true"]::before, .point:hover::before { background: var(--color-primary-text); box-shadow: 0 0 0 3px var(--color-selected); }
  .point:active { cursor: grabbing; }
  .surface:disabled, .point:disabled { cursor: default; }
  .xtick, .ytick { position: absolute; color: var(--color-text-3); font: var(--type-caption); white-space: nowrap; }
  .ytick { right: calc(100% + 14px); transform: translateY(50%); }
  .xtick { top: calc(100% + 14px); }
  .unavailable { left: 50%; translate: -50% 0; }
  .axis { display: grid; gap: var(--spacing-sm); padding: var(--spacing-sm); }
  .axis label { display: grid; align-items: center; grid-template-columns: 7ch minmax(0, 1fr); gap: var(--spacing-sm); }
</style>
