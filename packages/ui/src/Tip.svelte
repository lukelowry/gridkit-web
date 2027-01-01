<script module lang="ts">
  /** The one that says so now: it takes over from any other. */
  let shown = $state.raw('');
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import { trackFloating } from './floating.js';

  /** A symbol that says what it stands for when pointed at, tapped or focused. */
  let { text, children }: { text: string; children: Snippet } = $props();
  const id = $props.id();
  let symbol: HTMLSpanElement;
  const show = () => { shown = id; }, hide = () => { if (shown === id) shown = ''; };
  function mount(node: HTMLSpanElement) {
    const cleanup = trackFloating(node, () => symbol, 'center');
    node.showPopover();
    return cleanup;
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<span class="tip" role="img" aria-label={text} tabindex="0" bind:this={symbol}
  onmouseenter={show} onmouseleave={() => { if (document.activeElement !== symbol) hide(); }} onfocus={show} onblur={hide}
  onkeydown={event => { if (shown === id && event.key === 'Escape') { event.stopPropagation(); hide(); } }}>{@render children()}</span>
<!-- Apart from the menus and dialogs that are open, which it leaves open. -->
{#if shown === id}<span class="c-popover" popover="manual" role="tooltip" {@attach mount}>{text}</span>{/if}

<style>
  .tip { position: relative; display: inline-flex; vertical-align: middle; border-radius: var(--radius-sm); }
  /* Small symbols are pointed at within a larger area. */
  .tip::after { content: ''; position: absolute; inset: calc(-1 * var(--spacing-sm)); }
  .tip:focus-visible { outline-offset: var(--focus-width); }
  .c-popover { width: max-content; padding: var(--spacing-xs) var(--spacing-sm); border-radius: var(--radius-md); white-space: pre-line; pointer-events: none; }
</style>
