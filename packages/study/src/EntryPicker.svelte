<script lang="ts">
  import { labelOf, type OpenCase } from 'case';
  import type { ElementRecord, ElementTarget } from 'formats';
  import PickerPanel from 'ui/PickerPanel.svelte';
  import Popover from 'ui/Popover.svelte';
  import VirtualTable from 'ui/VirtualTable.svelte';

  let { opened, of, plural, selected, unresolved, id, label, describedby, onselect }: {
    opened: OpenCase;
    /** The elements to choose among, and what they are called together. */
    of: ElementTarget; plural: string;
    selected: ElementRecord | undefined;
    /** What stands for one the case does not have. */
    unresolved: string;
    id: string; label: string;
    /** What says why the choice is not valid, while it is not. */
    describedby: string | undefined;
    onselect: (id: string) => void;
  } = $props();
  let query = $state(''), open = $state(false);
  let table = $state<VirtualTable>();
  const entry = $derived(selected && labelOf(selected));
  const source = $derived(opened.table({ target: of, keys: ['name'], state: null }));
</script>

<Popover {label} width={380} align="end" onopen={() => { query = ''; open = true; }} onclose={() => { open = false; }}>
  {#snippet trigger(popup)}
    <button {id} type="button" class="c-select" aria-label={label} popovertarget={popup}
      role="combobox" aria-expanded={open} aria-haspopup="dialog" aria-controls={popup}
      aria-invalid={!!describedby || undefined} aria-describedby={describedby}
      onkeydown={event => { if (event.key === 'ArrowDown') { event.preventDefault(); document.getElementById(popup)?.showPopover(); } }}>
      <span>{entry ? entry.label + (entry.name && ` — ${entry.name}`) : unresolved ? `Unresolved (${unresolved})` : 'Choose…'}</span>
    </button>
  {/snippet}
  {#snippet children(close)}
    {#if open}
      <PickerPanel label={`Find ${plural.toLowerCase()}`} bind:query height={280} virtual onfocusresults={() => table?.focus()}>
        <VirtualTable bind:this={table} {source} columns={[{ key: 'name', label: 'Name', width: 220 }]} {query} label={plural}
          identity={{ label: 'ID', width: 96 }} emptyText={`No matching ${plural.toLowerCase()}.`}
          bind:selected={() => entry?.id ?? null, id => { if (id !== null) { onselect(id); close(); } }} />
      </PickerPanel>
    {/if}
  {/snippet}
</Popover>
