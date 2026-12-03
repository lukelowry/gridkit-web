<script lang="ts">
  import type { TableColumn } from '../ui/table.js';
  import Icon from '../ui/Icon.svelte';
  import PickerPanel from '../ui/PickerPanel.svelte';
  import Popover from '../ui/Popover.svelte';
  import { filterChoices } from '../ui/filter.js';

  let { columns, onshow, onmove, onreset }: {
    columns: readonly (TableColumn & { visible: boolean })[];
    onshow: (key: string, visible: boolean) => void;
    onmove: (key: string, direction: number) => void;
    onreset: () => void;
  } = $props();
  let query = $state('');
  const shown = $derived(filterChoices(columns, query, column => `${column.label} ${column.group ?? ''}`));
</script>

<Popover label="Columns" width={320} align="end" onopen={() => { query = ''; }}>
  {#snippet trigger(id)}<button class="c-icon-btn" aria-label="Columns" title="Columns" popovertarget={id}><Icon name="columns" /></button>{/snippet}
  {#snippet children(close)}
    <PickerPanel label="Find columns" search={columns.length > 6} bind:query empty={!shown.length} emptyText="No matching columns.">
      {#snippet header()}<h2>Columns</h2><button class="c-icon-btn" aria-label="Close columns" title="Close columns" onclick={close}><Icon name="close" /></button>{/snippet}
      {#each shown as column (column.key)}
        {@const index = columns.findIndex(item => item.key === column.key)}
        <div class="column-row">
          <label class="column-name"><input type="checkbox" checked={column.visible}
            aria-label={`Show ${column.group ? `${column.group} ` : ''}${column.label}`}
            onchange={event => onshow(column.key, event.currentTarget.checked)} />
            <span title={column.group ? `${column.group}: ${column.label}` : column.label}>{column.label}</span>
          </label>
          <div class="column-order">
            <button class="c-icon-btn" aria-label={`Move ${column.label} left`} title="Move left" disabled={index === 0} onclick={() => onmove(column.key, -1)}><Icon name="up" /></button>
            <button class="c-icon-btn" aria-label={`Move ${column.label} right`} title="Move right" disabled={index === columns.length - 1} onclick={() => onmove(column.key, 1)}><Icon name="chevron" /></button>
          </div>
        </div>
      {/each}
      {#snippet footer()}<span>ID stays visible.</span><button onclick={onreset}>Reset columns</button>{/snippet}
    </PickerPanel>
  {/snippet}
</Popover>

<style>
  .column-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 4px; padding-inline: 4px; min-height: 44px; border-top: 1px solid var(--color-divider); }
  .column-row:hover, .column-row:focus-within { background: var(--color-row-hover); }
  .column-name { display: flex; align-items: center; gap: 8px; min-width: 0; min-height: 44px; cursor: pointer; }
  .column-name > span { min-width: 0; overflow-wrap: anywhere; }
  .column-order { display: flex; }
  .column-order :global(svg) { transform: rotate(-90deg); }
</style>
