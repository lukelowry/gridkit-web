<script lang="ts">
  import { collections } from '@gridkit/library';
  import { collectionLabel, type Entry } from '../domain/entries.js';
  import { classesOf } from './rows.js';
  import Popover from '../ui/Popover.svelte';
  import PickerPanel from '../ui/PickerPanel.svelte';
  import ChoiceRow from '../ui/ChoiceRow.svelte';
  import Icon from '../ui/Icon.svelte';
  import { filterChoices } from '../ui/filter.js';

  let { entries, value = $bindable('') }: {
    entries: readonly Entry[]; value?: string;
  } = $props();
  let query = $state('');
  const choices = $derived(classesOf(entries));
  const selected = $derived(choices.find(choice => choice.key === value));
  const shown = $derived(filterChoices(choices, query, choice => choice.display));
</script>

<Popover label="Filter by class" width={280} align="end" onopen={() => { query = ''; }}>
  {#snippet trigger(id)}
    <button type="button" class="c-icon-btn" class:filtered={!!selected} aria-label="Filter by class" aria-describedby={id + '-selection'}
      aria-haspopup="dialog" title={`Filter by class: ${selected?.display ?? 'All classes'}`} popovertarget={id}>
      <Icon name="filter" />
    </button>
    <span class="sr-only" id={id + '-selection'}>{selected?.display ?? 'All classes'}</span>
  {/snippet}
  {#snippet children(close)}
    <PickerPanel label="Find classes" search={choices.length > 6} bind:query empty={!shown.length && !!query.trim()} emptyText="No matching classes.">
      {#snippet header()}<h2>Filter by class</h2>{/snippet}
      {#if !query.trim()}<ChoiceRow label="All classes" ariaLabel="All classes" detail={entries.length.toLocaleString()} selected={!value} onselect={() => { value = ''; close(); }} />{/if}
      {#each collections as collection (collection)}
        {@const items = shown.filter(choice => choice.collection === collection)}
        {#if items.length}
          <div class="c-choice-group" role="group" aria-label={collectionLabel[collection]}>
            <p class="c-choice-label">{collectionLabel[collection]}</p>
            {#each items as choice (choice.key)}
              <ChoiceRow label={choice.display} ariaLabel={choice.display} detail={choice.count.toLocaleString()} selected={value === choice.key} onselect={() => { value = choice.key; close(); }} />
            {/each}
          </div>
        {/if}
      {/each}
    </PickerPanel>
  {/snippet}
</Popover>

<style>
  .filtered { color: var(--color-primary-text); background: var(--color-selected); border-color: var(--color-selection-border); }
</style>
