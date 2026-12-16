<script lang="ts">
  import IconButton from './IconButton.svelte';
  import Menu from './Menu.svelte';
  import type { MenuGroups } from '@gridkit/workspace';

  let { label, groups, disabled = false }: { label: string; groups: MenuGroups; disabled?: boolean } = $props();
</script>

<Menu {label} {groups} align="end">
  {#snippet trigger(id, expanded)}
    <IconButton {label} icon="more" {disabled} aria-haspopup="menu" aria-expanded={expanded} aria-controls={id} popovertarget={id} />
  {/snippet}
</Menu>
