<script lang="ts">
  import type { MarkDefinition } from '../domain/views.js';
  import Icon from '../ui/Icon.svelte';
  import PickerPanel from '../ui/PickerPanel.svelte';
  import Popover from '../ui/Popover.svelte';
  import { markName, optionAt, propertiesOf, readsAt } from './mappings.js';

  // What each mark drawn maps, the one drawn on top first: every property a column can map to and the columns it reads, an
  // advanced one only once mapped.
  let { marks }: { marks: readonly MarkDefinition[] } = $props();
  const groups = $derived(marks.toReversed().map(mark => ({ id: mark.id, name: markName(mark), properties: propertiesOf(mark).flatMap(property => {
    const reads = readsAt(property.path, optionAt(mark, property.path));
    return property.advanced && !reads.length ? [] : [{ path: property.path, name: property.title[0]!.toUpperCase() + property.title.slice(1), reads }];
  }) })));
  const bases = { change: { icon: 'delta', name: 'change' }, percent: { icon: 'percent', name: 'percent change' } } as const;
</script>

<Popover label="Mappings" width={280} align="end">
  {#snippet trigger(id)}
    <button type="button" class="c-icon-btn" aria-label="Mappings" title="Mappings" aria-haspopup="dialog" popovertarget={id}><Icon name="mapping" /></button>
  {/snippet}
  {#snippet children()}
    <PickerPanel label="Find mappings" search={false}>
      {#snippet header()}<h2>Mappings</h2>{/snippet}
      {#each groups as group (group.id)}
        <div class="c-choice-group" role="group" aria-label={group.name}>
          <p class="c-choice-label">{group.name}</p>
          <dl>
            {#each group.properties as property (property.path)}
              <div class={['mapping', { unmapped: !property.reads.length }]}>
                <dt>{property.name}</dt>
                {#if property.reads.length}
                  <dd class="c-action__detail" title={property.reads.map(read => read.output).join(', ')}>
                    {#each property.reads as read, index (index)}{#if index}, {/if}{read.output}{#if read.basis !== 'value'}<Icon name={bases[read.basis].icon} /><span class="sr-only">{bases[read.basis].name}</span>{/if}{/each}
                  </dd>
                {:else}<dd class="sr-only">None</dd>{/if}
              </div>
            {/each}
          </dl>
        </div>
      {/each}
    </PickerPanel>
  {/snippet}
</Popover>

<style>
  dl { display: grid; margin: 0; }
  /* Aligned with a choice row, and read only, so no taller than its text. */
  .mapping { display: flex; align-items: center; gap: var(--spacing-sm); padding: var(--spacing-2xs) var(--spacing-sm); font: var(--type-control); }
  .unmapped { opacity: var(--opacity-disabled); }
  dt { flex: none; }
  dd :global(svg) { width: 12px; height: 12px; margin-inline-start: 1px; vertical-align: -2px; }
</style>
