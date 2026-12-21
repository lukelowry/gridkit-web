<script lang="ts">
  import { hasScale, signalChoices, type MarkDefinition, type PropertyRow } from 'workspace';
  import { getSession } from '../../context.js';
  import Icon from '../../ui/Icon.svelte';
  import MappingEditor from './MappingEditor.svelte';
  import MappingLabel from './MappingLabel.svelte';

  let { active, row, target }: { active: boolean; row: PropertyRow; target: MarkDefinition['target'] } = $props();
  const { mappings } = getSession();
  let open = $state(false);
  const selected = $derived(row.reads.length === 1 ? row.reads[0]!.output : '');
  const sources = $derived.by(() => {
    const fields = row.signals.map(({ id, unit }) => ({ id, unit }));
    if (selected && !fields.some(field => field.id === selected)) fields.push({ id: selected, unit: undefined });
    return signalChoices(fields, field => field.id, ({ id, unit }, source) => {
      const label = row.signalLabel(id);
      const prefix = source === 'Monitor' || source === 'State' ? source + ' ' : '';
      const suffix = unit && source !== 'Derived' && label.toLowerCase() !== unit.toLowerCase() ? ' (' + unit + ')' : '';
      return { id, label: prefix + label + suffix };
    });
  });
</script>

{#snippet signal()}
  <select aria-label="Signal" value={selected} onchange={event => mappings.choose(row, event.currentTarget.value)}>
    <button><selectedcontent></selectedcontent></button>
    {#if !selected}
      <option value="" disabled>{row.reads.map(read => row.signalLabel(read.output)).join(', ')}</option>
    {/if}
    {#each sources as group (group.label)}
      <optgroup label={group.label}>
        {#each group.items as option (option.id)}
          <option value={option.id} title={row.descriptions.get(option.id)}>{option.label}</option>
        {/each}
      </optgroup>
    {/each}
  </select>
{/snippet}

<details class="c-details" bind:open>
  <summary class="c-action"><Icon name="chevron" /><MappingLabel {row} /></summary>
  {#if open}
    <section aria-label={row.label}>
      {#if hasScale(row)}
        <MappingEditor {active} {row} {target} {signal} />
      {:else}
        {@render signal()}
      {/if}
    </section>
  {/if}
</details>

<style>
  details { min-width: 0; }
  summary { font: var(--type-control); }
  details[open] > summary { font: var(--type-label); background: var(--color-surface-2); }
  section { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--spacing-sm); padding: var(--spacing-sm) var(--spacing-sm) var(--spacing-md); }
  select { justify-self: center; width: min(14rem, 100%); text-overflow: ellipsis; }
</style>
