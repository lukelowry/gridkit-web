<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import Icon from './Icon.svelte';

  let { text, children, ...button }: HTMLButtonAttributes & { text: string; children: Snippet } = $props();
</script>

<button type="button" {...button}>
  {@render children()}<span>{text}</span><Icon name="chevron" />
</button>

<style>
  button { display: inline-flex; align-items: center; gap: var(--spacing-xs); min-width: 0; max-width: 100%; min-height: var(--spacing-touch-h); padding: 0 var(--spacing-xs); font: var(--type-label); }
  span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  button :global(svg), button :global(img) { flex: none; }
  @media (max-width: 767px) {
    button { gap: var(--spacing-2xs); padding-inline: var(--spacing-2xs); font: var(--type-compact); }
    button > :global(svg:last-child) { width: 12px; }
  }
</style>
