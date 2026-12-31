<script lang="ts">
  import { flushSync, type Snippet } from 'svelte';
  import { trackFloating } from './floating.js';
  import { focusWithin } from './focus.js';
  let { label, width, align = 'start', trigger, children, onopen, onclose }: {
    label: string; width?: number; align?: 'start' | 'end';
    trigger: Snippet<[string]>; children: Snippet<[() => void]>; onopen?: () => void; onclose?: () => void;
  } = $props();
  const id = $props.id();
  let anchor: HTMLDivElement, popup: HTMLDivElement;
  export function close() {
    popup.hidePopover();
    anchor.querySelector('button')?.focus({ preventScroll: true });
  }
  function mount(node: HTMLDivElement) { return trackFloating(node, () => anchor, align); }
</script>

<div class="popover-anchor" bind:this={anchor}>{@render trigger(id)}</div>
<div {id} popover="auto" role="dialog" tabindex="-1" aria-label={label} class="c-popover" style:width={width === undefined ? undefined : width + 'px'} bind:this={popup} {@attach mount}
  onkeydown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } }}
  onbeforetoggle={event => { if (event.newState === 'open') flushSync(() => onopen?.()); else onclose?.(); }}
  ontoggle={event => {
    if (event.newState === 'open' && popup.matches(':popover-open') && !popup.contains(document.activeElement)) focusWithin(popup, 'chosen');
  }}>
  {@render children(close)}
</div>
