<script lang="ts">
  import {
    mappingTarget, signalChoices, signalLabel, type MenuGroups, type Preferences, type PropertyRow,
  } from 'workspace';
  import { getSession } from '../../context.js';
  import DockPanel from '../../ui/DockPanel.svelte';
  import IconButton from '../../ui/IconButton.svelte';
  import MappingRow from './MappingRow.svelte';
  import MappingLabel from './MappingLabel.svelte';
  import MappingSection from './MappingSection.svelte';
  import MappingPopover from './MappingPopover.svelte';
  import SubmenuRow from '../../ui/SubmenuRow.svelte';
  import { tutorial } from '../../ui/tutorial.js';

  let { active, side, movable, collapsed = $bindable(false), onclose }: {
    active: boolean; side: Preferences['dockSide']; movable: boolean; collapsed?: boolean;
    onclose: () => void;
  } = $props();
  const { mappings } = getSession();
  const id = $props.id();
  const monitoredNext = (outputs: readonly string[]) => outputs.map(output => signalLabel(output)).join(', ') + ' on next run';
  /** Signals available to this property, including any it already reads. */
  function choices(row: PropertyRow, later: (id: string) => boolean): MenuGroups {
    const current = new Set(row.reads.map(read => read.output));
    const ids = new Set([...row.signals.map(field => field.id), ...current]);
    return signalChoices(ids, id => id, id => {
      const muted = later(id);
      return { label: row.signalLabel(id), checked: current.has(id), muted, tutorial: mappingTarget(row.key, id),
        description: [row.descriptions.get(id), muted && monitoredNext([id])].filter(Boolean).join('\n') || undefined,
        run: () => mappings.choose(row, id) };
    });
  }
</script>

<DockPanel panel="mappings" {side} {movable} bind:collapsed {onclose}>
  {#snippet actions()}
    <IconButton label="Reset case mappings" icon="undo" disabled={!mappings.customized} onclick={() => mappings.reset()} />
  {/snippet}
  <div class="list c-options">
    {#each mappings.groups as group (group.mark.id)}
      {@const buses = group.mark.id === 'buses'}
      <MappingSection title={group.name}>
        {#each group.rows.filter(row => row.reads.length) as row (row.key)}
          <MappingRow {row} {active} target={group.mark.target} />
        {/each}
        <MappingPopover icon="add" label={'Add new mapping, ' + group.name} text="Add new mapping"
          {@attach tutorial(buses ? 'elevation' : undefined, buses ? 'color' : undefined)}>
          {#snippet children(close)}
            {#each group.rows as row (row.key)}
              {@const next = row.nextRun.length ? monitoredNext(row.nextRun) : ''}
              {@const blocked = !row.signals.length && !row.reads.length}
              <SubmenuRow label={row.label} groups={choices(row, group.later)} disabled={blocked} data-picker-choice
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
