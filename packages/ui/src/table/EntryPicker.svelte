<script lang="ts">
  import type { EntryLabel } from '../domain/entries.js';
  import type { TableSource } from '../ui/table.js';
  import { entryColumns } from './rows.js';
  import Popover from '../ui/Popover.svelte';
  import PickerPanel from '../ui/PickerPanel.svelte';
  import VirtualTable from '../ui/VirtualTable.svelte';

  let { source, selected, id, label, collectionLabel, unresolved, invalid, describedby, onselect }: {
    source: TableSource; selected: EntryLabel | undefined; id: string; label: string; collectionLabel: string;
    unresolved: string; invalid: boolean; describedby?: string | undefined; onselect: (key: string) => void;
  } = $props();
  let query = $state(''), open = $state(false);
  let table = $state<VirtualTable>();
</script>

<Popover {label} width={380} align="end" onopen={() => { query = ''; open = true; }} onclose={() => { open = false; }}>
  {#snippet trigger(popup)}
    <button {id} type="button" class="c-select" aria-label={label} popovertarget={popup}
      role="combobox" aria-expanded={open} aria-haspopup="dialog" aria-controls={popup}
      aria-invalid={invalid || undefined} aria-describedby={describedby}
      onkeydown={event => { if (event.key === 'ArrowDown') { event.preventDefault(); document.getElementById(popup)?.showPopover(); } }}>
      <span>{selected ? `${selected.label}${selected.name ? ` — ${selected.name}` : ''}` : unresolved ? `Unresolved (${unresolved})` : 'Choose…'}</span>
    </button>
  {/snippet}
  {#snippet children(close)}
    {#if open}
      <PickerPanel label={`Find ${collectionLabel.toLowerCase()}`} bind:query height={280} virtual onfocusresults={() => table?.focus()}>
        <VirtualTable bind:this={table} {source} columns={entryColumns} {query} label={collectionLabel} identity={{ label: 'ID', width: 96 }}
          bind:selected={() => selected?.id ?? null, key => {
            if (key !== null) { onselect(key); close(); }
          }} emptyText={`No matching ${collectionLabel.toLowerCase()}.`} />
      </PickerPanel>
    {/if}
  {/snippet}
</Popover>
