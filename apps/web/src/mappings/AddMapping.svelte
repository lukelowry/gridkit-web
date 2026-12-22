<script lang="ts">
  import { mappingTarget, type MappingRow } from 'workspace';
  import IconButton from '../ui/IconButton.svelte';
  import PickerPanel from '../ui/PickerPanel.svelte';
  import Popover from '../ui/Popover.svelte';
  import SubmenuRow from '../ui/SubmenuRow.svelte';
  import { tutorial } from '../ui/tutorial.js';
  import { signalGroups } from './signals.js';

  /** `rows` are the properties that read nothing yet. */
  let { name, rows }: { name: string; rows: readonly MappingRow[] } = $props();
  const label = $derived('Add new mapping, ' + name);
  let open = $state(false);
</script>

<Popover {label} width={200} align="end" onopen={() => { open = true; }} onclose={() => { open = false; }}>
  {#snippet trigger(id)}
    <IconButton icon="add" {label} title="Add new mapping" aria-haspopup="dialog" popovertarget={id}
      {@attach tutorial(rows.map(row => mappingTarget(row.key)).filter(target => target !== undefined))} />
  {/snippet}
  {#snippet children(close)}
    {#if open}
      <PickerPanel {label} search={false} maxHeight={560}>
        {#each rows as row (row.key)}
          {@const groups = signalGroups(row)}
          <SubmenuRow label={row.label} {groups} disabled={!groups.length} data-picker-choice
            title={groups.length ? undefined : 'No signals to map'} onleave={close} {@attach tutorial(mappingTarget(row.key))}>
            <span class="c-action__label">{row.name}</span>
          </SubmenuRow>
        {/each}
      </PickerPanel>
    {/if}
  {/snippet}
</Popover>
