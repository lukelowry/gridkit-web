<script lang="ts">
  import { onDestroy } from 'svelte';

  let { edge, value, min, max, controls, label, inline = false, tabindex = 0, onpreview, oncommit, onreset }: {
    edge: 'left' | 'right' | 'top';
    value: number; min: number; max: number;
    controls: string; label: string; inline?: boolean; tabindex?: 0 | -1;
    onpreview: (value: number | null) => void;
    oncommit: (value: number) => void;
    onreset: () => void;
  } = $props();
  const orientation = $derived(edge === 'top' ? 'horizontal' : 'vertical');
  const direction = $derived(edge === 'right' ? 1 : -1);
  let handle: HTMLDivElement;
  let editing = $state(false);
  let drag = $state<{ pointer: number; origin: number; start: number; moved: boolean } | null>(null);
  const position = (event: PointerEvent) => orientation === 'vertical' ? event.clientX : event.clientY;
  const bounded = (next: number) => Math.round(Math.max(min, Math.min(max, next)));
  onDestroy(() => { if (drag?.moved) onpreview(null); });

  function start(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0) return;
    handle.focus({ preventScroll: true });
    handle.setPointerCapture(event.pointerId);
    drag = { pointer: event.pointerId, origin: position(event), start: value, moved: false };
    event.preventDefault();
  }
  function move(event: PointerEvent) {
    if (drag?.pointer !== event.pointerId) return;
    const delta = position(event) - drag.origin;
    if (!drag.moved && Math.abs(delta) < 3) return;
    drag.moved = true;
    onpreview(bounded(drag.start + direction * delta));
  }
  function finish(pointer: number, event?: PointerEvent) {
    if (drag?.pointer !== pointer) return;
    const { start, origin, moved } = drag;
    drag = null;
    if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer);
    if (moved) onpreview(null);
    if (!event) return;
    const delta = position(event) - origin;
    if (moved || Math.abs(delta) >= 3) oncommit(bounded(start + direction * delta));
    else editing = true;
  }
  function finishEdit(input: HTMLInputElement, apply: boolean, restoreFocus: boolean) {
    if (!editing) return;
    editing = false;
    if (apply && input.validity.valid && Number.isFinite(input.valueAsNumber) && input.valueAsNumber !== value) oncommit(input.valueAsNumber);
    if (restoreFocus) handle.focus({ preventScroll: true });
  }
  function keydown(event: KeyboardEvent) {
    const step = event.shiftKey ? 40 : 10;
    const backward = orientation === 'vertical' ? 'ArrowLeft' : 'ArrowUp';
    const forward = orientation === 'vertical' ? 'ArrowRight' : 'ArrowDown';
    if (drag) {
      if (event.key !== 'Escape') return;
      finish(drag.pointer);
    }
    else if (event.key === backward) oncommit(bounded(value - direction * step));
    else if (event.key === forward) oncommit(bounded(value + direction * step));
    else if (event.key === 'Home') oncommit(min);
    else if (event.key === 'End') oncommit(max);
    else if (event.key === 'Enter') onreset();
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
</script>

<!-- A focusable separator is the WAI-ARIA window-splitter widget. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div bind:this={handle} class={['resize-handle', orientation, edge, { inline, dragging: drag?.moved }]}
  role="separator" {tabindex} aria-label={label} aria-orientation={orientation} aria-controls={controls}
  aria-valuemin={Math.round(min)} aria-valuemax={Math.round(max)} aria-valuenow={Math.round(value)}
  aria-valuetext={`${Math.round(value)} pixels`} title="Drag to resize. Click to edit. Enter resets."
  onpointerdown={start} onpointermove={move} onpointerup={event => finish(event.pointerId, event)}
  onpointercancel={event => finish(event.pointerId)} onlostpointercapture={event => finish(event.pointerId)}
  onkeydown={keydown} ondblclick={inline ? undefined : () => { editing = false; handle.focus({ preventScroll: true }); onreset(); }}>
  {#if !inline}<span aria-hidden="true"></span>{/if}
</div>
{#if editing}
  <input class="resize-input" type="number" inputmode="numeric" aria-label={`${label} in pixels`}
    min={Math.round(min)} max={Math.round(max)} step="1" value={value}
    {@attach node => { node.focus({ preventScroll: true }); node.select(); }}
    onblur={e => finishEdit(e.currentTarget, true, false)}
    onkeydown={e => {
      if (e.key !== 'Enter' && e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      finishEdit(e.currentTarget, e.key === 'Enter', true);
    }} />
{/if}

<style>
  /* The thin boundary has a larger invisible hit area; its grip is also a full-size touch target. */
  .resize-handle { position: absolute; z-index: 4; touch-action: none; user-select: none; color: var(--color-text-3); }
  .horizontal { inset: -6px 0 auto; height: 12px; cursor: ns-resize; }
  .vertical { inset: 0 auto 0 -6px; width: 12px; cursor: ew-resize; }
  .right { inset: 0 calc(-1 * var(--resize-overhang, 6px)) 0 auto; cursor: col-resize; }
  .resize-handle::before { content: ''; position: absolute; background: var(--color-outline); }
  .horizontal::before { inset: 5px 0 auto; height: 1px; }
  .vertical::before { inset: 0 auto 0 5px; width: 1px; }
  .inline::before { inset: 22% var(--resize-overhang, 6px) 22% auto; background: var(--resize-mark); }
  .inline:focus-visible::before { outline: var(--focus-ring); outline-offset: -1px; }
  .inline.dragging::before { inset-block: 0 auto; height: var(--vt-guide-height); pointer-events: none; }
  .resize-input { position: absolute; z-index: 5; inset-inline: 3px; top: 50%; transform: translateY(-50%); width: calc(100% - 6px); min-width: 0; max-width: 9ch; padding-inline: var(--spacing-xs); font-variant-numeric: tabular-nums; }
  .left + .resize-input { inset-inline: var(--spacing-xl) auto; }
  .top + .resize-input { inset: var(--spacing-xl) auto auto 50%; transform: translateX(-50%); }
  @media (max-width: 767px), (any-pointer: coarse) { .inline { width: 24px; } }
  .resize-handle span { position: absolute; display: grid; place-items: center; width: 44px; height: 44px; }
  .horizontal span { left: calc(50% - 22px); top: -16px; }
  .vertical span { top: calc(50% - 22px); left: -16px; }
  .resize-handle span::after { content: ''; border-radius: var(--radius-sm); background: currentColor; box-shadow: 0 0 0 3px var(--color-surface-1); }
  .horizontal span::after { width: 28px; height: 3px; }
  .vertical span::after { width: 3px; height: 28px; }
  .resize-handle:hover, .resize-handle:focus-visible, .dragging { color: var(--color-primary-text); }
  .resize-handle:hover::before, .resize-handle:focus-visible::before, .dragging::before { background: currentColor; }
  .resize-handle:focus-visible { outline: none; }
  .resize-handle:focus-visible span::after { outline: var(--focus-ring); outline-offset: 3px; }
  @media (forced-colors: active) {
    .resize-handle { color: ButtonText; }
    .resize-handle::before, .resize-handle span::after { background: currentColor; forced-color-adjust: none; }
    .resize-handle:focus-visible { color: Highlight; }
  }
</style>
