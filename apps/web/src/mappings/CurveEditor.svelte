<script lang="ts">
  import { onDestroy, tick, type Snippet } from 'svelte';
  import { curveValue, extentOf, fixedExtent, outputExtent, reframe, rescaleOutputs, signalExtent, type MenuGroups, type Anchor, type Curve, type Extent, type ScaledMapping } from 'workspace';

  import MappingPopover from './MappingPopover.svelte';
  import { nearestInput, position, span, trace } from './curve-plot.js';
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
  const help = $props.id();
  let plot: HTMLDivElement;
  let ghost = $state.raw<Anchor>();
  let inspected = $state<number>();
  let drag = $state.raw<{
    pointer: number; index: number; start: Anchor; pos: Anchor; x: Extent; y: Extent;
    width: number; height: number; original: Curve;
  }>();
  let hold: ReturnType<typeof setTimeout> | undefined;
  let moved = false;
  let frame = 0;
  let pending: Curve | undefined;
  onDestroy(() => { clearTimeout(hold); cancelAnimationFrame(frame); });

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
  const line = $derived(trace(curve, x, y));
  const path = $derived(line.map(([a, b], i) => (i ? 'L' : 'M') + a * 100 + ',' + (1 - b) * 100).join(' '));
  const percentAt = (value: number, axis: Extent) => Math.max(0, Math.min(1, position(value, axis))) * 100 + '%';
  const activePoint = $derived(drag?.index ?? inspected);
  const preview = $derived(ghost ?? (activePoint === undefined ? undefined : points[activePoint]));
  const ticks = $derived(inputs && [input(x[0]), input(x[0] + span(x) / 2), input(x[1])]);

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
    await tick();
    plot?.querySelectorAll<HTMLButtonElement>('.point')[i]?.focus({ preventScroll: true });
  }
  function near(event: PointerEvent, box = plot.getBoundingClientRect()): Anchor | undefined {
    const px = event.clientX - box.left, py = box.bottom - event.clientY;
    const touch = event.pointerType === 'touch';
    const at = nearestInput(line, box.width, box.height, px, py, touch ? 15 : 9);
    if (at === undefined) return;
    const a = x[0] + at * span(x), b = curveValue(curve, a);
    // Leave the handles' own hit areas clear and keep adjacent inputs strictly ordered.
    for (const [input, output] of points) {
      if (Math.abs(input - a) <= span(x) / 1000 ||
        Math.hypot((input - a) * box.width / span(x), (output - b) * box.height / span(y)) < (touch ? 18 : 12)) return;
    }
    return [a, b];
  }
  function insert(point: Anchor) {
    const i = points.findIndex(p => p[0] >= point[0]);
    if (i <= 0 || point[0] >= points[i]![0]) return;
    ghost = undefined;
    onchange({ ...curve, anchors: points.toSpliced(i, 0, point) });
    void focusPoint(i);
    return i;
  }
  function addFromKeyboard() {
    if (axis || drag) return;
    // Start in the widest interval. The newly focused point can be moved with the arrow keys.
    let i = 1;
    for (let j = 2; j < points.length; j++) {
      if (points[j]![0] - points[j - 1]![0] > points[i]![0] - points[i - 1]![0]) i = j;
    }
    const at = (points[i - 1]![0] + points[i]![0]) / 2;
    if (at <= points[i - 1]![0] || at >= points[i]![0]) return;
    insert([at, curveValue(curve, at)]);
  }
  function remove(i: number) {
    if (axis || i <= 0 || i >= points.length - 1 || drag) return;
    inspected = undefined;
    ghost = undefined;
    onchange({ ...curve, anchors: points.toSpliced(i, 1) });
    void focusPoint(i - 1);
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
  function start(event: PointerEvent & { currentTarget: HTMLButtonElement }, index?: number) {
    if (drag || event.button !== 0 || !event.isPrimary || axis && (!fixed || index === undefined)) return;
    const original = curve;
    const box = plot.getBoundingClientRect();
    const point = index === undefined ? near(event, box) : points[index];
    if (!point) return;
    const i = index ?? insert(point);
    if (i === undefined) return;
    // Keep capture on the surface for a new point. It exists before the inserted handle renders.
    event.currentTarget.setPointerCapture(event.pointerId);
    const { width, height } = box;
    moved = false;
    drag = { pointer: event.pointerId, index: i, start: point, pos: [event.clientX, event.clientY], width, height, x, y, original };
    if (event.pointerType === 'touch' && index !== undefined && i > 0 && i < points.length - 1) {
      hold = setTimeout(() => { drag = undefined; remove(i); }, 550);
    }
  }
  function slide(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointer) return;
    const { start, pos, width, height, index } = drag;
    if (!moved && Math.hypot(event.clientX - pos[0], event.clientY - pos[1]) < 3) return;
    clearTimeout(hold);
    moved = true;
    const steps = event.shiftKey ? 1000 : 200;
    const delta = (pixels: number, size: number) => Math.round(pixels / size * steps) / steps;
    move(index, start[0] + delta(event.clientX - pos[0], width) * span(x),
      start[1] + delta(pos[1] - event.clientY, height) * span(y));
  }
  function finish(event: PointerEvent) {
    if (drag?.pointer !== event.pointerId) return;
    clearTimeout(hold);
    cancelAnimationFrame(frame);
    if (event.type === 'pointercancel') {
      pending = undefined;
      onchange(drag.original);
    }
    flush();
    drag = undefined;
    inspected = undefined;
  }
  const capture = { onpointerup: finish, onpointercancel: finish, onlostpointercapture: finish };
  function adjust(event: KeyboardEvent, i: number) {
    if (drag) return;
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); remove(i); return; }
    const dx = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
    const dy = Number(event.key === 'ArrowUp') - Number(event.key === 'ArrowDown');
    if (!dx && (!dy || axis)) return;
    event.preventDefault();
    inspected = i;
    const step = event.shiftKey ? 0.001 : 0.01;
    move(i, points[i]![0] + dx * span(x) * step, points[i]![1] + dy * span(y) * step);
  }
</script>

{#snippet configure()}
  <MappingPopover label="Configure" icon="more" title="Signal settings">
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

{#snippet field(label: string, control: Snippet, action: Snippet)}
  <div class="field">
    <span class="caption">{label}</span>
    <div class="control">{@render control()}</div>
    <div class="action">{@render action()}</div>
  </div>
{/snippet}

{#snippet options()}
  {#if !axis}<OptionsMenu label="Curve options" groups={interpolation} />{/if}
{/snippet}

<div class="editor" role="group" aria-label="Mapping curve">
  {@render field(palette ? 'Palette' : 'Range', palette ?? outputRange, options)}
  <span id={help} class="sr-only">
    {#if !axis}Press Enter on the plot to insert a point. Right-click, hold on touch, or press Delete to remove an interior point.{/if}
    Use the arrow keys to move a point and Shift for fine steps.
  </span>
  <div class={['plot', { color: !!gradient }]} {@attach node => { plot = node; }}>
    {#if gradient}
      <span class="c-ramp" aria-hidden="true" style:background-image={gradient}></span>
    {/if}
    {#each [0, 0.5, 1] as at, index (at)}
      <span class="ytick" style:bottom={at * 100 + '%'}>{output(y[0] + at * span(y))}{suffix}</span>
      {#if ticks && (ticks[0] !== ticks[2] || at === 0.5)}
        <span class={['xtick', { crowded: at === 0.5 && ticks[0] !== ticks[2] && ticks.some(tick => tick.length > 7) }]}
          style:left={at * 100 + '%'} style:transform={'translateX(-' + at * 100 + '%)'}>{ticks[index]}</span>
      {/if}
    {/each}
    {#if !inputs}<span class="xtick unavailable">No samples</span>{/if}
    <button class={['surface', { inserting: !!ghost, dragging: !!drag }]} type="button" aria-label="Mapping plot" aria-describedby={help} disabled={axis}
      {...capture} onpointerdown={event => start(event)}
      onpointermove={event => {
        if (drag) slide(event);
        else if (!axis && !event.buttons && event.pointerType !== 'touch') ghost = near(event);
      }}
      onpointerleave={() => ghost = undefined}
      onclick={event => { if (!event.detail) addFromKeyboard(); }}
      oncontextmenu={event => event.preventDefault()}>
      <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
        <path class="grid" d="M25 0V100M50 0V100M75 0V100M0 25H100M0 50H100M0 75H100" />
        {#if y[0] < 0}<path class="zero" d={'M0 ' + y[1] / span(y) * 100 + 'H100'} />{/if}
        <path d={path} />
        {#if !axis}<path class="hit" d={path} />{/if}
      </svg>
    </button>
    {#if ghost}
      <span class="ghost" aria-hidden="true" style:left={percentAt(ghost[0], x)} style:bottom={percentAt(ghost[1], y)}></span>
    {/if}
    {#each points as point, i (i)}
      {@const interior = i > 0 && i < points.length - 1}
      <button type="button" class={['point', { dragging: drag?.index === i }]}
        aria-label={'Point ' + (i + 1) + ', ' + readout(point)} aria-describedby={help}
        aria-keyshortcuts={axis ? 'ArrowLeft ArrowRight' : 'ArrowUp ArrowDown ArrowLeft ArrowRight' + (interior ? ' Delete Backspace' : '')}
        disabled={axis && !fixed} title={axis && !fixed ? 'Set fixed extents to move the endpoints' : undefined}
        style:left={percentAt(point[0], x)} style:bottom={percentAt(point[1], y)}
        onpointerenter={() => { if (!drag) inspected = i; }} onpointerleave={() => inspected = undefined}
        onfocus={event => { if (event.currentTarget.matches(':focus-visible')) inspected = i; }}
        onblur={() => inspected = undefined}
        oncontextmenu={event => {
          event.preventDefault();
          event.stopPropagation();
          if (event.button === 2 || event.ctrlKey) remove(i);
        }}
        onkeydown={event => adjust(event, i)} {...capture}
        onpointerdown={event => start(event, i)} onpointermove={slide}></button>
    {/each}
    {#if preview}
      <span class={['readout', { below: position(preview[1], y) > 0.5 }]} aria-hidden="true"
        style:left={percentAt(preview[0], x)} style:bottom={percentAt(preview[1], y)}
        style:--offset={-100 * Math.min(1, Math.max(0, position(preview[0], x))) + '%'}>{readout(preview)}</span>
    {/if}
  </div>
  {@render field('Signal', signal, configure)}
</div>

<style>
  .editor { display: grid; grid-template-columns: var(--mapping-columns); column-gap: var(--spacing-sm); align-items: end; }
  .field { display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; align-items: end; }
  .caption, .action { grid-row: 1; display: flex; align-items: center; height: var(--control-height); }
  .caption { color: var(--color-text-2); font: var(--type-compact); }
  .control { grid-area: 1 / 2 / span 2; min-width: 0; display: grid; grid-template-rows: subgrid; }
  .control :global(.scale-range) { gap: var(--spacing-sm); }
  .control :global(.scale-range label) { font: var(--type-caption); color: var(--color-text-2); }
  .plot {
    grid-column: 2; position: relative; height: clamp(96px, min(33cqh, 50cqw), 248px);
    margin-block: var(--spacing-lg) calc(var(--spacing-md) + 1.5rem);
    background: var(--color-surface-1); outline: 1px solid var(--color-border);
  }
  .plot .c-ramp { position: absolute; inset-block: 0; right: calc(100% + var(--spacing-md)); width: var(--spacing-compact); height: auto; }
  svg, .surface { display: block; position: absolute; inset: 0; width: 100%; height: 100%; }
  path { stroke: var(--color-primary-text); stroke-width: 1.6; vector-effect: non-scaling-stroke; fill: none; }
  .grid, .zero { stroke: var(--color-divider); stroke-width: 1; }
  .zero { stroke: var(--color-graph-line); }
  /* Only a press on the line owns a touch gesture. Swipes elsewhere scroll the dock. */
  svg { pointer-events: none; touch-action: none; }
  .hit { stroke: transparent; stroke-width: 30; pointer-events: stroke; }
  .surface, .point { padding: 0; min-height: 0; border: 0; background: transparent !important; -webkit-touch-callout: none; }
  .surface { cursor: default; border-radius: 0; opacity: 1; }
  .surface.inserting { cursor: crosshair; }
  .point, .ghost { position: absolute; transform: translate(-50%, 50%); border-radius: 50%; }
  .point { display: grid; place-items: center; width: 24px; height: 24px; cursor: grab; touch-action: none; }
  .point::before, .ghost {
    content: ''; width: 9px; height: 9px; border-radius: 50%; box-sizing: border-box;
    border: 1.5px solid var(--color-primary-text); background: var(--color-surface-1);
  }
  .ghost { pointer-events: none; background: var(--color-selected); border-style: dashed; }
  .point:not(:disabled):is(:hover, :focus-visible, .dragging)::before { background: var(--color-primary-text); }
  .point.dragging, .surface.dragging { cursor: grabbing; }
  .point:disabled { cursor: default; }
  .xtick, .ytick, .readout { position: absolute; color: var(--color-text-3); font: var(--type-caption); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .ytick { right: calc(100% + var(--spacing-md)); transform: translateY(50%); }
  .color .ytick { right: calc(100% + var(--spacing-xl)); }
  .xtick { top: calc(100% + var(--spacing-md)); }
  .unavailable { left: 50%; translate: -50% 0; }
  .readout {
    pointer-events: none; transform: translate(var(--offset), calc(-1 * var(--spacing-md))); max-width: 100%; overflow: hidden;
    padding: var(--spacing-2xs) var(--spacing-compact); border-radius: var(--radius-sm);
    color: var(--color-surface-1); background: var(--color-text-1);
  }
  .readout.below { transform: translate(var(--offset), calc(100% + var(--spacing-md))); }
  .axis { display: grid; gap: var(--spacing-sm); padding: var(--spacing-sm); }
  .axis label { display: grid; align-items: center; grid-template-columns: 7ch minmax(0, 1fr); gap: var(--spacing-sm); }
  @container mapping (max-width: 22rem) {
    .xtick.crowded { display: none; }
    .control :global(.c-field) { gap: var(--spacing-xs); padding-inline: var(--spacing-compact); }
  }
  @media (pointer: coarse) {
    .point { width: 36px; height: 36px; }
    .point::before { width: 11px; height: 11px; }
  }
</style>
