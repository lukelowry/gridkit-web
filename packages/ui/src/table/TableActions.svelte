<script lang="ts">
  import type { classesOf } from '@gridkit/workspace';
  import type ElementTable from './ElementTable.svelte';
  import ClassPicker from './ClassPicker.svelte';
  import TableColumns from './TableColumns.svelte';
  let { table, choices, selectedClass = $bindable() }: { table: ElementTable; choices: ReturnType<typeof classesOf>; selectedClass: string } = $props();
  const state = $derived(table.controls());
</script>
<div class="c-toolbar__group" role="group" aria-label="Table controls">
  <ClassPicker {choices} bind:value={selectedClass} />
  <TableColumns columns={state.columns} onshow={state.show} onmove={state.move} onreset={state.reset} />
</div>
