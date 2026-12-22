<script lang="ts">
  import type { Snippet } from 'svelte';
  import Flyout from '../ui/Flyout.svelte';

  let { name, label, detail, children }: {
    name: string; label: string; detail: string; children: Snippet;
  } = $props();
</script>

<Flyout {label} width={280} data-picker-choice>
  <span class="c-action__label">{name}</span>
  <small class="c-action__detail">{detail}</small>
  {#snippet panel()}{@render children()}{/snippet}
</Flyout>
