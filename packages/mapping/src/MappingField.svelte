<script lang="ts">
  import type { Snippet } from 'svelte';

  let { label, children }: { label: string; children: Snippet } = $props();
</script>

<div class="field" role="group" aria-label={label}>
  <span class="caption" aria-hidden="true">{label}</span>
  <div class="control">{@render children()}</div>
</div>

<style>
  .field { display: grid; grid-template-columns: 4.25rem minmax(0, 1fr); gap: var(--spacing-sm); }
  .caption { display: flex; align-items: center; height: var(--control-height); color: var(--color-text-2); font: var(--type-compact); }
  .control { display: grid; gap: var(--spacing-xs); min-width: 0; }
  .control :global(select) { width: 100%; }
  /* A value beside what it looks like: a palette, a curve, or the colors of categories. */
  .control :global(.c-select > span) { flex: 1; }
  .control :global(.swatch) { flex: none; width: 56px; }
  /* A dialog opens rather than a menu, so the select's glyph points on. */
  .control :global(.c-select.opens::after) { rotate: -45deg; translate: -2px 0; }
  @container mapping (max-width: 19rem) { .control :global(.swatch) { width: var(--spacing-xl); } }
</style>
