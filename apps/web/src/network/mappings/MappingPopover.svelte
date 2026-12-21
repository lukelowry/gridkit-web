<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import type { IconName } from 'workspace';
  import Icon from '../../ui/Icon.svelte';
  import IconButton from '../../ui/IconButton.svelte';
  import PickerPanel from '../../ui/PickerPanel.svelte';
  import Popover from '../../ui/Popover.svelte';

  let { icon, label, text, children: content, ...button }: Omit<HTMLButtonAttributes, 'children'> & {
    icon: IconName; label: string; text?: string;
    children: Snippet<[() => void]>;
  } = $props();
  let open = $state(false);
</script>

<Popover {label} width={280} align={text ? 'start' : 'end'} onopen={() => { open = true; }} onclose={() => { open = false; }}>
  {#snippet trigger(id)}
    {#if text}
      <button type="button" {...button} class="c-action" aria-label={label} aria-haspopup="dialog" popovertarget={id}>
        {text}<Icon name={icon} />
      </button>
    {:else}
      <IconButton {...button} {label} {icon} aria-haspopup="dialog" popovertarget={id} />
    {/if}
  {/snippet}
  {#snippet children(close)}
    {#if open}
      <PickerPanel {label} search={false} maxHeight={560}>
        {@render content(close)}
      </PickerPanel>
    {/if}
  {/snippet}
</Popover>

<style>
  .c-action { color: var(--color-text-2); font: var(--type-compact); gap: var(--spacing-compact); }
</style>
