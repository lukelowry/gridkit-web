<script lang="ts">
  import { getSession } from '../context.js';
  import { fieldId, fieldIssues, issueId, numberOf } from './fields.svelte.js';

  const { study } = getSession(), { fields, initialization } = study.format;
  /** The solver file's fields to show: a group's numbers, and with Integration's how the run initializes. */
  let { group }: { group: (typeof fields)[number]['group'] } = $props();
  const issues = fieldIssues(study);
  const value = $derived(study.value);
  const initial = $derived(value[initialization.key]);
</script>

{#each fields.filter(field => field.group === group) as field (field.key)}
  {@const id = fieldId(field.key)}
  <div class="property-row">
    <label for={id}>{field.label}{#if field.unit}<span class="field-unit" id={id + '-unit'}>{field.unit}</span>{/if}</label>
    <div class="property-control property-field">
      <input {id} aria-label={field.label} type="number" step={field.step} min={field.min} max={field.max}
        placeholder={field.key in value ? 'Invalid' : 'Unspecified'}
        bind:value={() => numberOf(value[field.key]), next => study.setField(field.key, next)}
        aria-invalid={issues.has(field.key) || undefined}
        aria-describedby={[field.unit ? id + '-unit' : undefined, issues.describes(field.key)].filter(Boolean).join(' ') || undefined} />
      <span class="sr-only" id={issueId(field.key)}>{issues.at(field.key)}</span>
    </div>
  </div>
{/each}
{#if group === 'Integration'}
  {@const { key, label, options } = initialization}
  <div class="property-row">
    <label for={fieldId(key)}>{label}</label>
    <div class="property-control property-field">
      <select id={fieldId(key)} value={typeof initial === 'string' ? initial : ''} aria-invalid={issues.has(key) || undefined}
        aria-describedby={issues.describes(key)} onchange={e => study.setField(key, e.currentTarget.value)}>
        <option value="">{key in value && typeof initial !== 'string' ? 'Invalid' : 'Unspecified'}</option>
        {#if typeof initial === 'string' && initial && !options.includes(initial)}<option value={initial}>{initial}</option>{/if}
        {#each options as option (option)}<option value={option}>{option}</option>{/each}
      </select>
      <span class="sr-only" id={issueId(key)}>{issues.at(key)}</span>
    </div>
  </div>
{/if}

<style>
  select { text-overflow: ellipsis; }
  /* A narrow dock shares its width evenly, so labels keep to a line or two. */
  @container property-sheet (max-width: 23rem) {
    .property-row { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--spacing-sm); }
  }
</style>
