<script lang="ts">
  import type { Snippet } from 'svelte';
  import { trackFloating } from './floating.js';
  import { focusWithin } from './focus.js';

  let { row, label, width, children, onclose }: {
    row: HTMLButtonElement; label: string; width: number; children: Snippet; onclose: () => void;
  } = $props();

  function mount(node: HTMLDivElement) {
    const cleanup = trackFloating(node, () => row, 'side');
    node.showPopover();
    focusWithin(node, 'chosen');
    return cleanup;
  }
</script>

<div class="c-popover" popover="auto" role="dialog" tabindex="-1" aria-label={label} style:width={width + 'px'}
  {@attach mount}
  onkeydown={event => {
    const field = event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement;
    if ((event.target as Element).closest('[role="dialog"]') !== event.currentTarget) return;
    if (event.key === 'Escape' || event.key === 'ArrowLeft' && !field) {
      event.preventDefault();
      event.stopPropagation();
      row.focus({ preventScroll: true });
      onclose();
    }
  }}
  ontoggle={event => { if (event.newState === 'closed' && event.currentTarget.isConnected) onclose(); }}>
  {@render children()}
</div>
