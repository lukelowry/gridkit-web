<script lang="ts">
  import { hasScale, type MappingRow as Row } from 'workspace';
  import Icon from '../ui/Icon.svelte';
  import MappingEditor from './MappingEditor.svelte';
  import MappingLabel from './MappingLabel.svelte';

  let { active, row }: { active: boolean; row: Row } = $props();
  let open = $state(false);
  const selected = $derived(row.reads.length === 1 ? row.reads[0]!.output : '');
  function optionLabel(label: string, unit: string | undefined, source: string) {
    const prefix = source === 'Monitor' || source === 'State' ? source + ' ' : '';
    const suffix = unit && source !== 'Derived' && label.toLowerCase() !== unit.toLowerCase() ? ' (' + unit + ')' : '';
    return prefix + label + suffix;
  }
</script>

{#snippet signal()}
  <select aria-label="Signal" value={selected} onchange={event => row.choose(event.currentTarget.value)}>
    <button><selectedcontent></selectedcontent></button>
    {#if !selected}
      <option value="" disabled>{row.reads.map(read => row.signalLabel(read.output)).join(', ')}</option>
    {/if}
    {#each row.choices() as group (group.label)}
      <optgroup label={group.label}>
        {#each group.items as option (option.id)}
          <option value={option.id} disabled={option.disabled} title={option.description}>{optionLabel(option.label, option.unit, group.label)}</option>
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
        <MappingEditor {active} {row} {signal} />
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
