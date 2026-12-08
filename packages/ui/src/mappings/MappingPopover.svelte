<script lang="ts">
  import type { Snippet } from 'svelte';
  import IconButton from '../ui/IconButton.svelte';
  import PickerPanel from '../ui/PickerPanel.svelte';
  import Popover from '../ui/Popover.svelte';

  let { kind, label = kind, disabled = false, children: content, footer }: {
    kind: 'Mappings' | 'Scales'; label?: string; disabled?: boolean;
    children: Snippet<[() => void]>; footer?: Snippet;
  } = $props();
</script>

<Popover {label} width={280} align="end">
  {#snippet trigger(id)}
    <IconButton {label} icon={kind === 'Mappings' ? 'mapping' : 'scale'} {disabled} aria-haspopup="dialog" popovertarget={id} />
  {/snippet}
  {#snippet children(close)}
    <PickerPanel {label} search={false} maxHeight={560} {footer}>
      {#snippet header()}<h2>{kind}</h2>{/snippet}
      {@render content(close)}
    </PickerPanel>
  {/snippet}
</Popover>
