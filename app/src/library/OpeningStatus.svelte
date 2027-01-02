<script lang="ts">
  import type { Opening } from '../opening.svelte.js';
  import { sizeOf } from './choices.js';

  /** Says how much of the case opening has arrived. */
  let { opening }: { opening: Opening } = $props();
  const { arrived } = $derived(opening);
</script>

<p role="status">Opening…{arrived ? ` ${sizeOf(arrived.received)} of ${sizeOf(arrived.total)}` : ''}</p>

<style>
  p { margin: 0; padding-inline: var(--spacing-md); color: var(--color-text-3); font: var(--type-caption); font-variant-numeric: tabular-nums; }
</style>
