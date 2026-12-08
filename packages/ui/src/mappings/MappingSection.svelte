<script lang="ts">
  import type { Snippet } from 'svelte';

  let { title, actions, children }: { title: string; actions?: Snippet; children: Snippet } = $props();
  const id = $props.id();
</script>

<div class="c-choice-group" role="group" aria-labelledby={id}>
  <div class="heading"><h2 {id}>{title}</h2>{@render actions?.()}</div>
  {@render children()}
</div>

<style>
  .heading { display: flex; align-items: center; justify-content: space-between; gap: var(--spacing-xs);
    min-height: var(--control-height); padding-inline: var(--spacing-sm) var(--spacing-xs); }
</style>
