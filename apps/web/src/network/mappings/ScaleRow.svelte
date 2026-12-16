<script lang="ts">
  import type { Snippet } from 'svelte';
  import Flyout from '../../ui/Flyout.svelte';

  let { name, label, swatch, detail, title, children }: {
    name: string; label: string; swatch?: string | undefined; detail?: string; title?: string; children: Snippet;
  } = $props();
</script>

<Flyout {label} {title} width={280} data-picker-choice>
  <span class="c-action__label">{name}</span>
  {#if swatch}<i class="c-ramp" style:background={swatch}></i>{:else if detail}<small class="c-action__detail">{detail}</small>{/if}
  {#snippet panel()}{@render children()}{/snippet}
</Flyout>

<style>
  .c-ramp { flex: none; width: 56px; }
</style>
