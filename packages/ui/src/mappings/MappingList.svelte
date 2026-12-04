<script lang="ts">
  import { targetKey, type FieldInfo } from '@gridkit/library';
  import type { Measure } from '../domain/measure.js';
  import type { MarkDefinition } from '../domain/views.js';
  import type { CaseMappings } from '../app/session.svelte.js';
  import type { NetworkPlan } from './plan.js';
  import type { RunSession } from '../simulation/run.svelte.js';
  import { sampledName } from '../simulation/sampled.js';
  import Icon from '../ui/Icon.svelte';
  import Lazy from '../ui/Lazy.svelte';
  import Menu from '../ui/Menu.svelte';
  import type { MenuItem } from '../ui/menu.js';
  import PickerPanel from '../ui/PickerPanel.svelte';
  import Popover from '../ui/Popover.svelte';
  import { reading } from './defaults.js';
  import { destinationOf, editable, markName, optionAt, propertiesOf, readsAt, signalsFor, type Destination, type MappedProperty } from './mappings.js';
  import { categoryExamples } from './numeric.js';

  // The one place the network's mappings are set. Each mark drawn, the one on top first, lists the properties a signal can map to
  // and what each reads; choosing one lists the signals it can read. An advanced property is listed once mapped, until then under
  // More properties.
  let { plan, run, mappings }: { plan: NetworkPlan; run: RunSession | null; mappings: CaseMappings } = $props();
  const { marks, inherited, settings } = $derived(plan);
  const recorded = $derived(run?.outputsByTarget ?? null);
  interface Row extends MappedProperty {
    key: string; name: string; value: unknown; reads: Measure[];
    /** The outputs it reads without a mapping of its own. */
    inherits: string[];
    signals: FieldInfo[]; nextRun: boolean;
  }
  const groups = $derived(marks.toReversed().map(mark => {
    const own = mappings.options[mark.id], signals = plan.fields(mark.target);
    const outputs = recorded?.get(targetKey(mark.target));
    const base = inherited.find(each => each.id === mark.id) ?? mark;
    const rows = propertiesOf(mark).map((property): Row => {
      const mine = !!own && Object.hasOwn(own, property.path), value = mine ? own[property.path] : property.path === 'color' ? mark.mappingColor : optionAt(mark, property.path);
      const reads = readsAt(property.path, value);
      const nextRun = recorded !== null && reads.some(({ output }) => { const name = sampledName(output); return name !== null && !outputs?.has(name); });
      return { ...property, key: mark.id + '/' + property.path, name: property.title[0]!.toUpperCase() + property.title.slice(1), value,
        reads, nextRun, inherits: readsAt(property.path, optionAt(base, property.path)).map(read => read.output),
        signals: signalsFor(property, signals) };
    });
    return { mark, name: markName(mark), rows: rows.filter(row => !row.advanced || row.reads.length), more: rows.filter(row => row.advanced && !row.reads.length) };
  }));
  const id = $props.id();
  const customized = $derived(Object.keys(mappings.options).length > 0);
  const bases = { change: { icon: 'delta', name: 'change' }, percent: { icon: 'percent', name: 'percent change' }, rate: { icon: 'rate', name: 'rate' } } as const;
  let open = $state.raw<{ key: string; anchor: HTMLButtonElement } | null>(null);
  /** The marks whose unmapped advanced properties are listed. */
  let expanded = $state.raw(new Set<string>());
  let editing = $state.raw<{ mark: MarkDefinition; destination: Destination; field: FieldInfo; value: unknown }>();

  function samples(mark: MarkDefinition, field: FieldInfo) {
    const values = categoryExamples(plan.document, mark.target, field.id, plan.state);
    return values.length ? values : [field.kind === 'text' ? 'Category 1' : 1];
  }
  /**
   * Choosing a signal reads it as the network reads it by default, and choosing the one read again reads none. Nothing is kept
   * where the mark beneath already does either: reads that signal, or reads none.
   */
  function choose(mark: MarkDefinition, row: Row, id: string) {
    const set = (node: unknown) => mappings.set(mark.id, row.path, node);
    if (row.reads.some(read => read.output === id)) set(row.inherits.length ? null : undefined);
    else if (row.inherits.includes(id)) set(undefined);
    else set(reading(row, row.signals.find(field => field.id === id)!));
  }
  /**
   * The signals `row` can read, the case's, then the state's, then a run's, with any it reads that none has; then what can be done
   * with the one it reads.
   */
  function choices(mark: MarkDefinition, row: Row, close: () => void): MenuItem[][] {
    const destination = destinationOf(mark, row), current = row.reads.map(read => read.output);
    const pick = (id: string): MenuItem => ({ label: id, checked: current.includes(id), run: () => choose(mark, row, id) });
    const ids = [...new Set([...row.signals.map(field => field.id), ...current])];
    const origin = (id: string) => id.startsWith('sim.') ? 2 : id.startsWith('state.') ? 1 : 0;
    const read = current.length === 1 ? row.signals.find(field => field.id === current[0]) : undefined;
    return [
      ...[0, 1, 2].map(group => ids.filter(id => origin(id) === group).map(pick)),
      read && editable(row, row.value, read.id) ? [{ label: 'Edit…', popup: 'dialog', run: () => {
        close(); editing = { mark, destination, field: read, value: row.value };
      } }] : [],
    ];
  }
  const unavailable = (row: Row) => !row.signals.length && !row.reads.length;
  function show(key: string, anchor: HTMLButtonElement) { open = { key, anchor }; }
</script>

{#snippet detail(reads: readonly Measure[])}
  {#if reads.length}
    <small class="c-action__detail" title={reads.map(read => read.output).join(', ')}>
      {#each reads as read, index (index)}{#if index}, {/if}{read.output}{#if read.basis !== 'value'}<Icon name={bases[read.basis].icon} /><span class="sr-only">{bases[read.basis].name}</span>{/if}{/each}
    </small>
  {/if}
{/snippet}

<Popover label="Mappings" width={280} align="end" onclose={() => { open = null; }}>
  {#snippet trigger(id)}
    <button type="button" class="c-icon-btn" aria-label="Mappings" title="Mappings" aria-haspopup="dialog" disabled={!marks.length} popovertarget={id}><Icon name="mapping" /></button>
  {/snippet}
  {#snippet children(close)}
    {#snippet property(mark: MarkDefinition, row: Row)}
      {@const blocked = unavailable(row)}
      <button type="button" class={['c-action', { unmapped: !row.reads.length }]} data-picker-choice aria-haspopup="menu" aria-expanded={open?.key === row.key}
        aria-describedby={row.nextRun ? id + row.key : undefined} aria-disabled={blocked || undefined} title={blocked ? 'No signals to map' : undefined}
        onclick={event => { if (!blocked) { if (open?.key === row.key) open = null; else show(row.key, event.currentTarget); } }}
        onkeydown={event => { if (event.key === 'ArrowRight' && !blocked) { event.preventDefault(); show(row.key, event.currentTarget); } }}>
        <span class="c-action__label">{row.name}</span>{@render detail(row.reads)}<span class="chevron"><Icon name="chevron" /></span>
      </button>
      {#if row.nextRun}
        <small id={id + row.key} class="recording-note">Available on next run.</small>
      {/if}
      {#if open?.key === row.key}
        <Menu label={destinationOf(mark, row).label} groups={choices(mark, row, close)} parent={open.anchor}
          onclose={() => { if (open?.key === row.key) open = null; }} />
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
            <button type="button" class="c-action unmapped" data-picker-choice aria-expanded={more} onclick={() => {
              expanded = new Set(more ? [...expanded].filter(id => id !== group.mark.id) : [...expanded, group.mark.id]);
            }}><span class="c-action__label">More properties</span><span class={['chevron', { down: more }]}><Icon name="chevron" /></span></button>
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
{#if editing}
  {@const edit = editing}
  <Lazy load={() => import('./MappingEditor.svelte')}>
    {#snippet children({ default: MappingEditor })}
      <MappingEditor destination={edit.destination} output={edit.field} value={edit.value} samples={() => samples(edit.mark, edit.field)}
        fit={{ background: settings.networkBackground || String(plan.theme.background),
          contrast: Math.max(plan.highContrast ? 7 : 1, settings.networkContrast) }}
        changeColor={settings.changeColor} network={{ sequential: settings.sequentialPalette, diverging: settings.divergingPalette }}
        onchange={node => mappings.set(edit.mark.id, edit.destination.path, node)} onclose={() => { editing = undefined; }} />
    {/snippet}
  </Lazy>
{/if}

<style>
  .recording-note { display: block; margin-inline: var(--spacing-sm); color: var(--color-text-2); }
  /* Grayed until it reads a signal. */
  .unmapped > .c-action__label { color: var(--color-text-3); }
  .chevron { display: inline-flex; flex: none; color: var(--color-text-3); transform: rotate(-90deg); }
  .chevron.down { transform: none; }
  .chevron :global(svg) { width: var(--option-icon-size); height: var(--option-icon-size); }
  .c-action__detail :global(svg) { width: 12px; height: 12px; margin-inline-start: 1px; vertical-align: -2px; }
</style>
