<script lang="ts">
  import { collectionLabel, type ClassRow } from 'case';
  import { collections } from 'formats';
  import { filterChoices, mark } from 'ui';
  import ChoiceRow from 'ui/ChoiceRow.svelte';
  import Icon from 'ui/Icon.svelte';
  import PickerPanel from 'ui/PickerPanel.svelte';
  import Popover from 'ui/Popover.svelte';
  import { classMark } from './marks.js';

  let { classes, value = $bindable('') }: { classes: readonly ClassRow[]; value?: string } = $props();
  let query = $state('');
  const selected = $derived(classes.find(({ key }) => key === value)?.display ?? 'All classes');
  const shown = $derived(filterChoices(classes, query, ({ display }) => display));
</script>

{#snippet choice(key: string, label: string, count: number, close: () => void)}
  <ChoiceRow {label} ariaLabel={label} detail={count.toLocaleString()} selected={value === key}
    onselect={() => { value = key; close(); }} {@attach mark(classMark(key))} />
{/snippet}
<Popover label="Filter by class" width={280} align="end" onopen={() => { query = ''; }}>
  {#snippet trigger(id)}
    <button type="button" class="secondary" aria-label={'Filter by class: ' + selected} title={'Filter by class: ' + selected}
      aria-haspopup="dialog" popovertarget={id} {@attach mark(classMark())}>
      <Icon name="filter" /><span>{selected}</span>
    </button>
  {/snippet}
  {#snippet children(close)}
    <PickerPanel label="Find classes" search={classes.length > 6} bind:query empty={!shown.length && !!query.trim()} emptyText="No matching classes">
      {#snippet header()}<h2>Filter by class</h2>{/snippet}
      {#if !query.trim()}{@render choice('', 'All classes', classes.reduce((sum, { count }) => sum + count, 0), close)}{/if}
      {#each collections as collection (collection)}
        {@const items = shown.filter(item => item.collection === collection)}
        {#if items.length}
          <div class="c-choice-group" role="group" aria-label={collectionLabel[collection]}>
            <p class="c-choice-label">{collectionLabel[collection]}</p>
            {#each items as { key, display, count } (key)}{@render choice(key, display, count, close)}{/each}
          </div>
        {/if}
      {/each}
    </PickerPanel>
  {/snippet}
</Popover>

<style>
  button { display: inline-flex; align-items: center; gap: var(--spacing-xs); min-width: 0; max-width: 10rem; padding-inline: var(--spacing-sm); font: var(--type-label); }
  button > :global(svg) { flex: none; }
  span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
</style>
