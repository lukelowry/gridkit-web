<script lang="ts">
  import type { Snippet } from 'svelte';

  let { title, children }: { title: string; children: Snippet } = $props();
  const id = $props.id();
</script>

<div class="c-choice-group" role="group" aria-labelledby={id}>
  <h2 {id}>{title}</h2>
  {@render children()}
</div>

<style>
  h2 { display: flex; align-items: center; min-height: var(--control-height); padding-inline: var(--spacing-sm); }
</style>
