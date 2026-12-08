<script lang="ts">
  import type { MarkDefinition } from '../domain/views.js';
  import type { CaseMappings } from '../app/session.svelte.js';
  import type { NetworkPlan } from './plan.js';
  import type { RunSession } from '../simulation/run.svelte.js';
  import Icon from '../ui/Icon.svelte';
  import { signalChoices } from './signal-choices.js';
  import { signalName } from '../domain/signals.js';
  import type { MenuGroups } from '../ui/menu.js';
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
  /** What the next run monitors of `outputs`, which the run has not recorded: `Vi monitored from the next run`. */
  const monitoredNext = (outputs: readonly string[]) => outputs.map(signalName).join(', ') + ' monitored from the next run';
  /** The signals `row` can read, the case's, then the state's, then a run's, with any it reads that none has. */
  function choices(mark: MarkDefinition, row: PropertyRow, later: (id: string) => boolean): MenuGroups {
    const current = row.reads.map(read => read.output);
    const ids = [...new Set([...row.signals.map(field => field.id), ...current])];
    return signalChoices(ids, id => id, id => ({ checked: current.includes(id), muted: later(id),
      description: [row.signals.find(field => field.id === id)?.label, later(id) && monitoredNext([id])].filter(Boolean).join('\n') || undefined,
      run: () => choose(mark, row, id) }));
  }
  const unavailable = (row: PropertyRow) => !row.signals.length && !row.reads.length;
</script>

<!-- An output the run has not recorded reads dimmed until the next run monitors it. -->
{#snippet detail(row: PropertyRow)}
  {#if row.reads.length}
    <small class="c-action__detail" title={row.reads.map(read => signalName(read.output)).join(', ')}>
      {#each row.reads as read, index (index)}{#if index}, {/if}<span class={{ later: row.nextRun.includes(read.output) }}>{signalName(read.output)}{#if read.basis !== 'value'}<Icon name={basisIcons[read.basis]} /><span class="sr-only">{basisNames[read.basis]}</span>{/if}</span>{/each}
    </small>
  {/if}
{/snippet}

{#snippet property(mark: MarkDefinition, row: PropertyRow, later: (id: string) => boolean)}
  {@const blocked = unavailable(row)}
  {@const next = row.nextRun.length ? monitoredNext(row.nextRun) : ''}
  <SubmenuRow label={row.label} groups={choices(mark, row, later)} disabled={blocked} data-picker-choice
    aria-describedby={next ? id + row.key : undefined} title={blocked ? 'No signals to map' : next || undefined}>
    <span class="c-action__label">{row.name}</span>{@render detail(row)}
  </SubmenuRow>
  {#if next}<span id={id + row.key} class="sr-only">{next}.</span>{/if}
{/snippet}

<MappingPopover kind="Mappings" disabled={!plan.marks.length}>
  {#each groups as group, i (group.mark.id)}
    <MappingSection title={group.name + ' Mappings'}>
      {#snippet actions()}
        {#if i === 0}<IconButton label="Reset case mappings" icon="undo" disabled={!customized} onclick={() => mappings.reset()} />{/if}
      {/snippet}
      {#each group.rows as row (row.key)}{@render property(group.mark, row, group.later)}{/each}
      {#if group.more.length}
        <details class="c-details">
          <summary><Icon name="chevron" />More properties</summary>
          {#each group.more as row (row.key)}{@render property(group.mark, row, group.later)}{/each}
        </details>
      {/if}
    </MappingSection>
  {/each}
</MappingPopover>

<style>
  .later { opacity: var(--opacity-disabled); }
  .c-action__detail :global(svg) { width: 12px; height: 12px; margin-inline-start: 1px; vertical-align: -2px; }
</style>
