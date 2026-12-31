<script lang="ts">
  import { solverFields } from 'formats';
  import type { StudyEditor } from './editor.svelte.js';
  import { fieldId } from './fields.js';
  import NumberField from './NumberField.svelte';

  /** A group's settings. */
  let { study, group }: { study: StudyEditor; group: (typeof solverFields)[number]['group'] } = $props();
</script>

{#each solverFields.filter(field => field.group === group) as { key, label, unit, step, min, max } (key)}
  {@const id = fieldId(key)}
  <div class="property-row">
    <label for={id}>{label}{#if unit}<span class="field-unit" id={id + '-unit'}>{unit}</span>{/if}</label>
    <div class="property-control property-field">
      <NumberField {study} field={key} {label} {step} {min} {max} describedby={unit ? id + '-unit' : undefined} />
    </div>
  </div>
{/each}

<style>
  /* A narrow dock shares its width evenly, so labels keep to a line or two. */
  @container settings (max-width: 23rem) {
    .property-row { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--spacing-sm); }
  }
</style>
