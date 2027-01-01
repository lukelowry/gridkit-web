<script lang="ts">
  import type { ComponentProps } from 'svelte';
  import DockPanel from 'ui/DockPanel.svelte';
  import MappingSection from './MappingSection.svelte';
  import type { Look } from './palettes.js';
  import type { MappingGroup } from './rows.js';

  let { groups, look, active, side, ...dock }: {
    groups: readonly MappingGroup[]; look: Look; active: boolean;
  } & Pick<ComponentProps<typeof DockPanel>, 'side' | 'movable' | 'mark' | 'onmove' | 'onclose'> = $props();
  // Keep the open mapping in view when the dock moves below the workspace.
  let expanded = $state<HTMLDetailsElement>();
  $effect(() => {
    if (side === 'bottom' && active && expanded?.open) expanded.scrollIntoView({ block: 'nearest' });
  });
</script>

<DockPanel {...dock} label="Mappings" {side}>
  <div class="c-scroll-region c-sections" ontogglecapture={({ target }) => {
    if (target instanceof HTMLDetailsElement && target.open) expanded = target;
  }}>
    <div>{#each groups as group (group.id)}<MappingSection {group} {look} />{/each}</div>
  </div>
</DockPanel>
