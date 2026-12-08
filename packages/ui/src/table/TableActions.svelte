<script lang="ts">
  import type { Entry } from '../domain/entries.js';
  import type ElementTable from './ElementTable.svelte';
  import ClassPicker from './ClassPicker.svelte';
  import TableColumns from './TableColumns.svelte';
  let { table, entries, selectedClass = $bindable() }: { table: ElementTable; entries: readonly Entry[]; selectedClass: string } = $props();
  const state = $derived(table.controls());
</script>
<div class="c-toolbar__group" role="group" aria-label="Table controls">
  <ClassPicker {entries} bind:value={selectedClass} />
  <TableColumns columns={state.columns} onshow={state.show} onmove={state.move} onreset={state.reset} />
</div>
