<script lang="ts">
  import type { Measure } from '../domain/measure.js';
  import type { MarkDefinition } from '../domain/views.js';
  import type { CaseMappings } from '../app/session.svelte.js';
  import type { NetworkPlan } from './plan.js';
  import type { RunSession } from '../simulation/run.svelte.js';
  import Icon from '../ui/Icon.svelte';
  import type { Command, MenuGroups } from '../ui/menu.js';
  import IconButton from '../ui/IconButton.svelte';
  import MappingSection from './MappingSection.svelte';
  import MappingPopover from './MappingPopover.svelte';
  import SubmenuRow from '../ui/SubmenuRow.svelte';
  import { magnitudeOf, reading } from './defaults.js';
  import { basisIcons, propertyGroups, type PropertyRow } from './mappings.js';

  // The one place the network's mappings are set. Each mark drawn, the one on top first, lists the properties a signal can map to
  // and what each reads; choosing one lists the signals it can read. An advanced property is listed once mapped, until then under
  // More properties.
  let { plan, run, mappings }: { plan: NetworkPlan; run: RunSession | null; mappings: CaseMappings } = $props();
  const groups = $derived(propertyGroups(plan, mappings.options, run?.outputsByTarget ?? null).map(({ rows, ...group }) =>
    ({ ...group, rows: rows.filter(row => !row.advanced || row.reads.length), more: rows.filter(row => row.advanced && !row.reads.length) })));
  const id = $props.id();
  const customized = $derived(Object.keys(mappings.options).length > 0);
  const basisNames = { change: 'change', percent: 'percent change' } as const;
  /**
   * Choosing a signal reads it as the network reads it by default, and choosing the one read again reads none. Nothing is kept
   * where the mark beneath already does either: reads that signal, or reads none.
   */
  function choose(mark: MarkDefinition, row: PropertyRow, id: string) {
    const set = (node: unknown) => mappings.set(mark.id, row.path, node);
    if (row.reads.some(read => read.output === id)) set(row.inherits.length ? null : undefined);
    else if (row.inherits.includes(id)) set(undefined);
    else set(reading(row, row.signals.find(field => field.id === id)!, magnitudeOf(row, id, plan.settings.changeColor)));
  }
  /** The signals `row` can read, the case's, then the state's, then a run's, with any it reads that none has. */
  function choices(mark: MarkDefinition, row: PropertyRow): MenuGroups {
    const current = row.reads.map(read => read.output);
    const pick = (id: string): Command => ({ label: id, checked: current.includes(id), description: row.signals.find(field => field.id === id)?.label, run: () => choose(mark, row, id) });
    const ids = [...new Set([...row.signals.map(field => field.id), ...current])];
    const source = (id: string) => id.startsWith('mon.') ? 'Monitor' : id.startsWith('state.') ? 'State'
      : id.startsWith('params.') ? 'Parameters' : 'Case';
    return ['Case', 'Parameters', 'State', 'Monitor'].map(label => ({ label, items: ids.filter(id => source(id) === label).map(pick) }));
  }
  const unavailable = (row: PropertyRow) => !row.signals.length && !row.reads.length;
</script>

{#snippet detail(reads: readonly Measure[])}
  {#if reads.length}
    <small class="c-action__detail" title={reads.map(read => read.output).join(', ')}>
      {#each reads as read, index (index)}{#if index}, {/if}{read.output}{#if read.basis !== 'value'}<Icon name={basisIcons[read.basis]} /><span class="sr-only">{basisNames[read.basis]}</span>{/if}{/each}
    </small>
  {/if}
{/snippet}

{#snippet property(mark: MarkDefinition, row: PropertyRow)}
  {@const blocked = unavailable(row)}
  <SubmenuRow label={row.label} groups={choices(mark, row)} disabled={blocked} data-picker-choice
    aria-describedby={row.nextRun ? id + row.key : undefined} title={blocked ? 'No signals to map' : row.nextRun ? 'Available on next run' : undefined}>
    <span class="c-action__label">{row.name}</span>{@render detail(row.reads)}{#if row.nextRun}<span class="next-run"><Icon name="play" /></span>{/if}
  </SubmenuRow>
  {#if row.nextRun}
    <span id={id + row.key} class="sr-only">Available on next run.</span>
  {/if}
{/snippet}

<MappingPopover kind="Mappings" disabled={!plan.marks.length}>
  {#each groups as group, i (group.mark.id)}
    <MappingSection title={group.name + ' Mappings'}>
      {#snippet actions()}
        {#if i === 0}<IconButton label="Reset case mappings" icon="undo" disabled={!customized} onclick={() => mappings.reset()} />{/if}
      {/snippet}
      {#each group.rows as row (row.key)}{@render property(group.mark, row)}{/each}
      {#if group.more.length}
        <details class="c-details">
          <summary><Icon name="chevron" />More properties</summary>
          {#each group.more as row (row.key)}{@render property(group.mark, row)}{/each}
        </details>
      {/if}
    </MappingSection>
  {/each}
</MappingPopover>

<style>
  .next-run { display: inline-flex; flex: none; color: var(--color-text-3); }
  .next-run :global(svg) { width: 12px; height: 12px; }
  .c-action__detail :global(svg) { width: 12px; height: 12px; margin-inline-start: 1px; vertical-align: -2px; }
</style>
