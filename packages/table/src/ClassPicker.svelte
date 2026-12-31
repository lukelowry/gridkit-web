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
  const selected = $derived(classes.find(({ key }) => key === value)?.display);
  const shown = $derived(filterChoices(classes, query, ({ display }) => display));
</script>

{#snippet choice(key: string, label: string, count: number, close: () => void)}
  <ChoiceRow {label} ariaLabel={label} detail={count.toLocaleString()} selected={value === key}
    onselect={() => { value = key; close(); }} {@attach mark(classMark(key))} />
{/snippet}
<Popover label="Filter by class" width={280} align="end" onopen={() => { query = ''; }}>
  {#snippet trigger(id)}
    <button type="button" class="c-icon-btn" class:filtered={!!selected} aria-label="Filter by class" aria-describedby={id + '-selection'}
      aria-haspopup="dialog" title={`Filter by class: ${selected ?? 'All classes'}`} popovertarget={id} {@attach mark(classMark())}>
      <Icon name="filter" />
    </button>
    <span class="sr-only" id={id + '-selection'}>{selected ?? 'All classes'}</span>
  {/snippet}
  {#snippet children(close)}
    <PickerPanel label="Find classes" search={classes.length > 6} bind:query empty={!shown.length && !!query.trim()} emptyText="No matching classes.">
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
  .filtered { color: var(--color-primary-text); background: var(--color-selected); border-color: var(--color-selection-border); }
</style>
