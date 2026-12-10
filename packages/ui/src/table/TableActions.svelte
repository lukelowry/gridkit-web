<script lang="ts">
  import { getWorkspace } from '../context.js';
  import type ElementTable from './ElementTable.svelte';
  import ClassPicker from './ClassPicker.svelte';
  import TableColumns from './TableColumns.svelte';
  let { table }: { table: ElementTable } = $props();
  const workspace = getWorkspace();
  const state = $derived(table.controls());
</script>
<div class="c-toolbar__group" role="group" aria-label="Table controls">
  <ClassPicker choices={table.classes()} bind:value={workspace.tableClass} />
  <TableColumns columns={state.columns} onshow={state.show} onmove={state.move} onreset={state.reset} />
</div>
