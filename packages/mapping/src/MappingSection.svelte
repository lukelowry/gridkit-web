<script lang="ts">
  import AddMapping from './AddMapping.svelte';
  import MappingRow from './MappingRow.svelte';
  import type { Look } from './palettes.js';
  import type { MappingGroup } from './rows.js';

  let { group, look }: { group: MappingGroup; look: Look } = $props();
  const id = $props.id();
  const mapped = $derived(group.rows.filter(row => row.reads.length));
  const unmapped = $derived(group.rows.filter(row => !row.reads.length));
</script>

<div class="c-choice-group" role="group" aria-labelledby={id}>
  <div class="heading">
    <h2 {id}>{group.name}</h2>
    {#if unmapped.length}<AddMapping name={group.name} rows={unmapped} />{/if}
  </div>
  {#each mapped as row (row.key)}<MappingRow {row} {look} />{/each}
</div>

<style>
  .heading { display: flex; align-items: center; justify-content: space-between; min-height: var(--control-height); padding-inline-start: var(--spacing-sm); }
</style>
