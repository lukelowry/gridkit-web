<script lang="ts">
  import { tick } from 'svelte';
  import IconButton from 'ui/IconButton.svelte';
  import AddMapping from './AddMapping.svelte';
  import MappingRow from './MappingRow.svelte';
  import type { Look } from './palettes.js';
  import type { MappingGroup } from './rows.js';

  let { group, look }: { group: MappingGroup; look: Look } = $props();
  const id = $props.id();
  const mapped = $derived(group.rows.filter(row => row.reads.length));
  const unmapped = $derived(group.rows.filter(row => !row.reads.length));
  let heading: HTMLElement;
  // Its button goes with what it resets, so focus moves to the heading's add.
  async function reset() {
    group.reset!();
    await tick();
    heading.querySelector<HTMLElement>('[aria-haspopup]')?.focus({ preventScroll: true });
  }
</script>

<div role="group" aria-labelledby={id}>
  <div class="heading" bind:this={heading}>
    <h2 {id}>{group.name}</h2>
    {#if group.reset}<IconButton icon="undo" label={`Reset ${group.name} mappings`} title="Reset mappings" onclick={reset} />{/if}
    {#if unmapped.length}<AddMapping name={group.name} rows={unmapped} />{/if}
  </div>
  {#each mapped as row (row.key)}<MappingRow {row} {look} />{/each}
</div>

<style>
  .heading { display: flex; align-items: center; min-height: var(--control-height); padding-inline-start: calc(var(--spacing-sm) + 1px); }
  h2 { margin-inline-end: auto; }
</style>
