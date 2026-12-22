<script lang="ts">
  import type { Preferences } from 'workspace';
  import { getSession } from '../context.js';
  import DockPanel from '../ui/DockPanel.svelte';
  import MappingSection from './MappingSection.svelte';

  let { active, side, movable, collapsed = $bindable(false), onclose }: {
    active: boolean; side: Preferences['dockSide']; movable: boolean; collapsed?: boolean;
    onclose: () => void;
  } = $props();
  const session = getSession(), { mappings } = session;
  // Keep the open mapping in view when the dock moves below the workspace.
  let expanded = $state<HTMLDetailsElement>();
  $effect(() => {
    if (side === 'bottom' && active && expanded?.open) expanded.scrollIntoView({ block: 'nearest' });
  });
</script>

<DockPanel label="Mappings" {side} {movable} bind:collapsed {onclose}
  options={[[{ label: 'Reset case mappings', icon: 'undo', disabled: !mappings.customized, run: () => mappings.reset() }]]}>
  <div class="list c-options" ontogglecapture={({ target }) => {
    if (target instanceof HTMLDetailsElement && target.open) expanded = target;
  }}>
    {#each session.mappingGroups as group (group.id)}<MappingSection {group} />{/each}
  </div>
</DockPanel>

<style>
  .list { flex: 1; min-height: 0; overflow: auto; overscroll-behavior: contain;
    grid-template-columns: minmax(0, 1fr); padding: var(--spacing-xs) var(--spacing-sm) var(--spacing-sm); }
  @container dock (min-width: 46rem) {
    .list { grid-template-columns: repeat(auto-fit, minmax(22rem, 1fr)); gap: var(--spacing-md); }
    .list > :global(.c-choice-group) { padding-top: 0; border-top: 0; }
  }
</style>
