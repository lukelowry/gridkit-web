<script lang="ts">
  import type { ComponentProps } from 'svelte';
  import DockPanel from 'ui/DockPanel.svelte';
  import MappingSection from './MappingSection.svelte';
  import type { Look } from './palettes.js';
  import type { MappingGroup } from './rows.js';

  let { groups, look, reset, active, side, collapsed = $bindable(false), ...dock }: {
    groups: readonly MappingGroup[]; look: Look;
    /** Puts back what the case's elements are mapped by on their own; null while they are. */
    reset: (() => void) | null;
    active: boolean; collapsed?: boolean;
  } & Pick<ComponentProps<typeof DockPanel>, 'side' | 'movable' | 'mark' | 'onmove' | 'onclose'> = $props();
  // Keep the open mapping in view when the dock moves below the workspace.
  let expanded = $state<HTMLDetailsElement>();
  $effect(() => {
    if (side === 'bottom' && active && expanded?.open) expanded.scrollIntoView({ block: 'nearest' });
  });
</script>

<DockPanel {...dock} label="Mappings" {side} bind:collapsed
  options={[[{ label: 'Reset case mappings', icon: 'undo', disabled: !reset, run: () => reset?.() }]]}>
  <div class="list c-options" ontogglecapture={({ target }) => {
    if (target instanceof HTMLDetailsElement && target.open) expanded = target;
  }}>
    {#each groups as group (group.id)}<MappingSection {group} {look} />{/each}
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
