<script lang="ts">
  import { mark } from 'ui';
  import IconButton from 'ui/IconButton.svelte';
  import PickerPanel from 'ui/PickerPanel.svelte';
  import Popover from 'ui/Popover.svelte';
  import SubmenuRow from 'ui/SubmenuRow.svelte';
  import { mappingMark, signalMenu, type MappingRow } from './rows.js';

  /** `rows` are the properties that read nothing yet. */
  let { name, rows }: { name: string; rows: readonly MappingRow[] } = $props();
  const label = $derived('Add new mapping, ' + name);
  let open = $state(false);
</script>

<Popover {label} width={200} align="end" onopen={() => { open = true; }} onclose={() => { open = false; }}>
  {#snippet trigger(id)}
    <IconButton icon="add" {label} title="Add new mapping" aria-haspopup="dialog" popovertarget={id}
      {@attach mark(...rows.map(row => mappingMark(row.key)))} />
  {/snippet}
  {#snippet children(close)}
    {#if open}
      <PickerPanel {label} search={false} maxHeight={560}>
        {#each rows as row (row.key)}
          {@const groups = signalMenu(row)}
          <SubmenuRow label={row.label} {groups} disabled={!groups.length} data-picker-choice
            title={groups.length ? undefined : 'No signals to map'} onleave={close} {@attach mark(mappingMark(row.key))}>
            <span class="c-action__label">{row.name}</span>
          </SubmenuRow>
        {/each}
      </PickerPanel>
    {/if}
  {/snippet}
</Popover>
