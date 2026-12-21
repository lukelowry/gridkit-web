<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import type { IconName } from 'workspace';
  import IconButton from '../../ui/IconButton.svelte';
  import PickerPanel from '../../ui/PickerPanel.svelte';
  import Popover from '../../ui/Popover.svelte';

  let { icon, label, children: content, ...button }: Omit<HTMLButtonAttributes, 'children'> & {
    icon: IconName; label: string;
    children: Snippet<[() => void]>;
  } = $props();
  let open = $state(false);
</script>

<Popover {label} width={280} align="end" onopen={() => { open = true; }} onclose={() => { open = false; }}>
  {#snippet trigger(id)}
    <IconButton {...button} {label} {icon} aria-haspopup="dialog" popovertarget={id} />
  {/snippet}
  {#snippet children(close)}
    {#if open}
      <PickerPanel {label} search={false} maxHeight={560}>
        {@render content(close)}
      </PickerPanel>
    {/if}
  {/snippet}
</Popover>
