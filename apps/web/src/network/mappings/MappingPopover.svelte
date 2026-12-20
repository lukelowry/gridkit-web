<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import IconButton from '../../ui/IconButton.svelte';
  import PickerPanel from '../../ui/PickerPanel.svelte';
  import Popover from '../../ui/Popover.svelte';

  let { kind, label = kind, disabled = false, children: content, footer, ...button }: Omit<HTMLButtonAttributes, 'children' | 'disabled'> & {
    kind: 'Mappings' | 'Scales'; label?: string; disabled?: boolean;
    children: Snippet<[() => void]>; footer?: Snippet;
  } = $props();
</script>

<Popover {label} width={280} align="end">
  {#snippet trigger(id)}
    <IconButton {...button} {label} icon={kind === 'Mappings' ? 'mapping' : 'scale'} {disabled} aria-haspopup="dialog" popovertarget={id} />
  {/snippet}
  {#snippet children(close)}
    <PickerPanel {label} search={false} maxHeight={560} {footer}>
      {@render content(close)}
    </PickerPanel>
  {/snippet}
</Popover>
