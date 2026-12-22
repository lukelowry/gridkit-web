<script lang="ts">
  import {
    mappingTarget, signalLabel, type MenuGroups, type Preferences, type MappingRow as Row,
  } from 'workspace';
  import { getSession } from '../context.js';
  import DockPanel from '../ui/DockPanel.svelte';
  import MappingRow from './MappingRow.svelte';
  import MappingLabel from './MappingLabel.svelte';
  import MappingSection from './MappingSection.svelte';
  import MappingPopover from './MappingPopover.svelte';
  import SubmenuRow from '../ui/SubmenuRow.svelte';
  import { tutorial } from '../ui/tutorial.js';

  let { active, side, movable, collapsed = $bindable(false), onclose }: {
    active: boolean; side: Preferences['dockSide']; movable: boolean; collapsed?: boolean;
    onclose: () => void;
  } = $props();
  const session = getSession(), { mappings } = session;
  const id = $props.id();
  // Keep the editor in view when the dock moves below the workspace.
  let expanded = $state<HTMLDetailsElement>();
  $effect(() => {
    if (side === 'bottom' && active && expanded?.open) expanded.scrollIntoView({ block: 'nearest' });
  });
  const monitoredNext = (outputs: readonly string[]) => outputs.map(output => signalLabel(output)).join(', ') + ' on next run';
  function choices(row: Row, groups: ReturnType<Row['choices']>): MenuGroups {
    return groups.map(group => ({ label: group.label, items: group.items.map(({ id, label, description, later, disabled }) => ({
      label, checked: row.reads.some(read => read.output === id), disabled: !!disabled, muted: !!later,
      tutorial: mappingTarget(row.key, id),
      description: [description, later && monitoredNext([id])].filter(Boolean).join('\n') || undefined,
      run: () => row.choose(id),
    })) }));
  }
</script>

<DockPanel label="Mappings" {side} {movable} bind:collapsed {onclose}
  options={[[{ label: 'Reset case mappings', icon: 'undo', disabled: !mappings.customized, run: () => mappings.reset() }]]}>
  <div class="list c-options" ontogglecapture={({ target }) => {
    if (target instanceof HTMLDetailsElement && target.open) expanded = target;
  }}>
    {#each session.mappingGroups as group (group.id)}
      {@const buses = group.id === 'buses'}
      <MappingSection title={group.name}>
        {#each group.rows.filter(row => row.reads.length) as row (row.key)}
          <MappingRow {row} {active} />
        {/each}
        <MappingPopover icon="add" label={'Add new mapping, ' + group.name} text="Add new mapping"
          {@attach tutorial(buses ? 'elevation' : undefined, buses ? 'color' : undefined)}>
          {#snippet children(close)}
            {#each group.rows as row (row.key)}
              {@const next = row.nextRun.length ? monitoredNext(row.nextRun) : ''}
              {@const sources = row.choices()}
              {@const blocked = !sources.length}
              <SubmenuRow label={row.label} groups={choices(row, sources)} disabled={blocked} data-picker-choice
                aria-describedby={next ? id + row.key : undefined} title={blocked ? 'No signals to map' : next || undefined}
                onleave={close} {@attach tutorial(mappingTarget(row.key))}>
                <MappingLabel {row} />
              </SubmenuRow>
              {#if next}<span id={id + row.key} class="sr-only">{next}.</span>{/if}
            {/each}
          {/snippet}
        </MappingPopover>
      </MappingSection>
    {/each}
  </div>
</DockPanel>

<style>
  .list { flex: 1; min-height: 0; overflow: auto; overscroll-behavior: contain; container-type: size;
    grid-template-columns: minmax(0, 1fr); padding: var(--spacing-xs) var(--spacing-sm) var(--spacing-sm); }
  @container dock (min-width: 46rem) {
    .list { grid-template-columns: repeat(auto-fit, minmax(22rem, 1fr)); gap: var(--spacing-md); }
    .list > :global(.c-choice-group) { padding-top: 0; border-top: 0; }
  }
</style>
