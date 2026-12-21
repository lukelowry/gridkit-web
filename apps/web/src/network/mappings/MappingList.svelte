<script lang="ts">
  import {
    mappingTarget, signalChoices, signalLabel, type MenuGroups, type PropertyRow,
  } from 'workspace';
  import { getSession } from '../../context.js';
  import MappingLabel from './MappingLabel.svelte';
  import IconButton from '../../ui/IconButton.svelte';
  import MappingSection from './MappingSection.svelte';
  import MappingPopover from './MappingPopover.svelte';
  import SubmenuRow from '../../ui/SubmenuRow.svelte';
  import { tutorial } from '../../ui/tutorial.js';

  const session = getSession(), { mappings } = session;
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
  const unavailable = (row: PropertyRow) => !row.signals.length && !row.reads.length;
</script>

<MappingPopover kind="Mappings" disabled={!mappings.groups.length} {@attach tutorial('elevation', 'color')}>
  {#each mappings.groups as group, i (group.mark.id)}
    <MappingSection title={group.name + ' Mappings'}>
      {#snippet actions()}
        <!-- The reset then has nothing to reset, so focus moves on to the mappings it reset. -->
        {#if i === 0}<IconButton label="Reset case mappings" icon="undo" disabled={!mappings.customized} onclick={({ currentTarget }) => {
          mappings.reset();
          currentTarget.closest('[role=group]')?.querySelector<HTMLElement>('[data-picker-choice]')?.focus();
        }} />{/if}
      {/snippet}
      {#each group.rows as row (row.key)}
        {@const blocked = unavailable(row)}
        {@const next = row.nextRun.length ? monitoredNext(row.nextRun) : ''}
        <SubmenuRow label={row.label} groups={choices(row, group.later)} disabled={blocked} data-picker-choice
          aria-describedby={next ? id + row.key : undefined} title={blocked ? 'No signals to map' : next || undefined}
          {@attach tutorial(mappingTarget(row.key))}>
          <MappingLabel {row} />
        </SubmenuRow>
        {#if next}<span id={id + row.key} class="sr-only">{next}.</span>{/if}
      {/each}
    </MappingSection>
  {/each}
</MappingPopover>
