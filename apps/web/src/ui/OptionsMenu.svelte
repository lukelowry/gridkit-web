<script lang="ts">
  import IconButton from './IconButton.svelte';
  import Menu from './Menu.svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import type { MenuGroups } from 'workspace';

  let { label, groups, disabled = false, ...button }: Omit<HTMLButtonAttributes, 'children' | 'disabled'> & {
    label: string; groups: MenuGroups; disabled?: boolean;
  } = $props();
</script>

<Menu {label} {groups} align="end">
  {#snippet trigger(id, expanded)}
    <IconButton {...button} {label} icon="more" {disabled} aria-haspopup="menu" aria-expanded={expanded} aria-controls={id} popovertarget={id} />
  {/snippet}
</Menu>
