<script lang="ts">
  import { getWorkspace } from '../context.js';
  import type ElementTable from './ElementTable.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import { tutorial } from '../ui/tutorial.js';
  import ClassPicker from './ClassPicker.svelte';
  import TableColumns from './TableColumns.svelte';
  let { table }: { table: ElementTable } = $props();
  const workspace = getWorkspace();
  const controls = $derived(table.controls());
  const showingState = $derived(workspace.tableName === 'state');
</script>
<div class="c-toolbar__group" role="group" aria-label="Table controls">
  <IconButton label="State" icon="state" aria-pressed={showingState}
    title={showingState ? 'Show model parameters' : 'Show state'} {@attach tutorial('state')}
    onclick={() => workspace.showTable(showingState ? 'model' : 'state')} />
  <ClassPicker choices={table.classes()} bind:value={workspace.tableClass} />
  <TableColumns columns={controls.columns} onshow={controls.show} onmove={controls.move} onreset={controls.reset} />
</div>
