<script lang="ts">
  import {
    basisIcons, mappingStep, signalChoices, signalLabel, type MenuGroups, type PropertyRow,
  } from 'workspace';
  import { getSession } from '../../context.js';
  import Icon from '../../ui/Icon.svelte';
  import IconButton from '../../ui/IconButton.svelte';
  import MappingSection from './MappingSection.svelte';
  import MappingPopover from './MappingPopover.svelte';
  import SubmenuRow from '../../ui/SubmenuRow.svelte';
  import { step } from '../../ui/tutorial.js';

  const session = getSession(), { mappings } = session;
  const id = $props.id();
  const basisNames = { change: 'change', percent: 'percent change' } as const;
  /** What the next run monitors of `outputs`, which the run has not recorded: `Vi monitored from the next run`. */
  const monitoredNext = (outputs: readonly string[]) => outputs.map(output => signalLabel(output)).join(', ') + ' monitored from the next run';
  /** Signals available to this property, including any it already reads. */
  function choices(row: PropertyRow, later: (id: string) => boolean): MenuGroups {
    const current = new Set(row.reads.map(read => read.output));
    const ids = new Set([...row.signals.map(field => field.id), ...current]);
    return signalChoices(ids, id => id, id => {
      const muted = later(id);
      return { label: row.signalLabel(id), checked: current.has(id), muted, step: mappingStep(row.key, id),
        description: [row.descriptions.get(id), muted && monitoredNext([id])].filter(Boolean).join('\n') || undefined,
        run: () => mappings.choose(row, id) };
    }, session.simulation.run?.solverNames);
  }
  const unavailable = (row: PropertyRow) => !row.signals.length && !row.reads.length;
</script>

{#snippet detail(row: PropertyRow)}
  {#if row.reads.length}
    <small class="c-action__detail" title={row.reads.map(read => row.signalLabel(read.output)).join(', ')}>
      {#each row.reads as read, index (index)}{#if index}, {/if}{row.signalLabel(read.output)}{#if read.basis !== 'value'}<Icon name={basisIcons[read.basis]} /><span class="sr-only">{basisNames[read.basis]}</span>{/if}{/each}
    </small>
  {/if}
{/snippet}

<MappingPopover kind="Mappings" disabled={!mappings.groups.length} {@attach step('elevation', 'color')}>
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
          {@attach step(mappingStep(row.key))}>
          <span class="c-action__label">{row.name}</span>{@render detail(row)}
        </SubmenuRow>
        {#if next}<span id={id + row.key} class="sr-only">{next}.</span>{/if}
      {/each}
    </MappingSection>
  {/each}
</MappingPopover>

<style>
  .c-action__detail :global(svg) { width: 12px; height: 12px; margin-inline-start: 1px; vertical-align: -2px; }
</style>
