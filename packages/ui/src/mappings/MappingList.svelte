<script lang="ts">
  import type { Measure } from '../domain/measure.js';
  import type { MarkDefinition } from '../domain/views.js';
  import type { CaseMappings } from '../app/session.svelte.js';
  import type { NetworkPlan } from './plan.js';
  import type { RunSession } from '../simulation/run.svelte.js';
  import Icon from '../ui/Icon.svelte';
  import type { Command, MenuGroups } from '../ui/menu.js';
  import PickerPanel from '../ui/PickerPanel.svelte';
  import Popover from '../ui/Popover.svelte';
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
  /** The marks whose unmapped advanced properties are listed. */
  let expanded = $state.raw(new Set<string>());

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
    const pick = (id: string): Command => ({ label: id, checked: current.includes(id), run: () => choose(mark, row, id) });
    const ids = [...new Set([...row.signals.map(field => field.id), ...current])];
    const origin = (id: string) => id.startsWith('sim.') ? 2 : id.startsWith('state.') ? 1 : 0;
    return [0, 1, 2].map(group => ids.filter(id => origin(id) === group).map(pick));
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

<Popover label="Mappings" width={280} align="end">
  {#snippet trigger(id)}
    <button type="button" class="c-icon-btn" aria-label="Mappings" title="Mappings" aria-haspopup="dialog" disabled={!plan.marks.length} popovertarget={id}><Icon name="mapping" /></button>
  {/snippet}
  {#snippet children()}
    {#snippet property(mark: MarkDefinition, row: PropertyRow)}
      {@const blocked = unavailable(row)}
      <SubmenuRow label={row.label} groups={choices(mark, row)} disabled={blocked} data-picker-choice
        aria-describedby={row.nextRun ? id + row.key : undefined} title={blocked ? 'No signals to map' : row.nextRun ? 'Available on next run' : undefined}>
        <span class={['c-action__label', { unmapped: !row.reads.length }]}>{row.name}</span>{@render detail(row.reads)}{#if row.nextRun}<span class="next-run"><Icon name="play" /></span>{/if}
      </SubmenuRow>
      {#if row.nextRun}
        <span id={id + row.key} class="sr-only">Available on next run.</span>
      {/if}
    {/snippet}
    <PickerPanel label="Find mappings" search={false} maxHeight={560}>
      {#snippet header()}<h2>Mappings</h2>{/snippet}
      {#each groups as group (group.mark.id)}
        <div class="c-choice-group" role="group" aria-label={group.name}>
          <p class="c-choice-label">{group.name}</p>
          {#each group.rows as row (row.key)}{@render property(group.mark, row)}{/each}
          {#if group.more.length}
            {@const more = expanded.has(group.mark.id)}
            <button type="button" class="c-action" data-picker-choice aria-expanded={more} onclick={() => {
              expanded = new Set(more ? [...expanded].filter(id => id !== group.mark.id) : [...expanded, group.mark.id]);
            }}><span class="c-action__label unmapped">More properties</span><span class={['c-action__chevron', { down: more }]}><Icon name="chevron" /></span></button>
            {#if more}{#each group.more as row (row.key)}{@render property(group.mark, row)}{/each}{/if}
          {/if}
        </div>
      {/each}
      {#snippet footer()}
        <button type="button" class="c-action" disabled={!customized} onclick={() => mappings.reset()}><Icon name="undo" />Reset case mappings</button>
      {/snippet}
    </PickerPanel>
  {/snippet}
</Popover>

<style>
  .next-run { display: inline-flex; flex: none; color: var(--color-text-3); }
  .next-run :global(svg) { width: 12px; height: 12px; }
  /* Grayed until it reads a signal. */
  .unmapped { color: var(--color-text-3); }
  .down { transform: none; }
  .c-action__detail :global(svg) { width: 12px; height: 12px; margin-inline-start: 1px; vertical-align: -2px; }
</style>
