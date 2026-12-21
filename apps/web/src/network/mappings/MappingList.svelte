<script lang="ts">
  import {
    mappingTarget, signalChoices, signalLabel, type MenuGroups, type PropertyRow,
  } from 'workspace';
  import { getSession } from '../../context.js';
  import MappingLabel from './MappingLabel.svelte';
  import MappingSection from './MappingSection.svelte';
  import MappingPopover from './MappingPopover.svelte';
  import SubmenuRow from '../../ui/SubmenuRow.svelte';
  import { tutorial } from '../../ui/tutorial.js';

  let { onedit }: { onedit: (key: string) => void } = $props();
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

{#snippet signalRow(row: PropertyRow, later: (id: string) => boolean, close?: () => void)}
  {@const blocked = !row.signals.length && !row.reads.length}
  {@const next = row.nextRun.length ? monitoredNext(row.nextRun) : ''}
  {@const description = id + (close ? '-choice-' : '-active-') + row.key}
  <SubmenuRow label={row.label} groups={choices(row, later)} disabled={blocked} data-picker-choice={close ? '' : undefined}
    aria-describedby={next ? description : undefined} title={blocked ? 'No signals to map' : next || undefined}
    onleave={close} {@attach tutorial(mappingTarget(row.key))}>
    <MappingLabel {row} />
  </SubmenuRow>
  {#if next}<span id={description} class="sr-only">{next}.</span>{/if}
{/snippet}

{#each mappings.groups as group (group.mark.id)}
  {@const buses = group.mark.id === 'buses'}
  {@const name = buses || group.mark.id === 'branches' ? group.name.toLowerCase() : group.name}
  <MappingSection title={group.name}>
    {#snippet actions()}
      <MappingPopover icon="add" label={'Add ' + name + ' mapping'} data-add
        {@attach tutorial(buses ? 'elevation' : undefined, buses ? 'color' : undefined)}>
        {#snippet children(close)}
          {#each group.rows as row (row.key)}
            {@render signalRow(row, group.later, close)}
          {/each}
        {/snippet}
      </MappingPopover>
    {/snippet}
    {#each group.rows.filter(row => row.reads.length) as row (row.key)}
      {#if row.scale}
        <button type="button" class="c-action" data-key={row.key} onclick={() => onedit(row.key)}>
          <MappingLabel {row} />
        </button>
      {:else}
        {@render signalRow(row, group.later)}
      {/if}
    {:else}
      <p>None</p>
    {/each}
  </MappingSection>
{/each}

<style>
  p { margin: 0; padding: var(--spacing-xs) var(--spacing-sm); color: var(--color-text-3); }
</style>
