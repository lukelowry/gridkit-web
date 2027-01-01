<script lang="ts">
  import { durationOf, eventTypes, type StudyEvent } from 'formats';
  import Icon from 'ui/Icon.svelte';
  import type { StudyEditor } from './editor.svelte.js';
  import EntryPicker from './EntryPicker.svelte';
  import { describing, eventKey, fieldId, issueId } from './fields.js';
  import NumberField from './NumberField.svelte';

  /** An event of the solver file. One of a type unknown here can only be removed. */
  let { study, event, index, onremove }: { study: StudyEditor; event: StudyEvent; index: number; onremove: () => void } = $props();
  const type = $derived(Object.hasOwn(eventTypes, event.type) ? eventTypes[event.type] : undefined);
  const name = $derived(`Event ${index + 1}`);
  const at = $derived({ index, fields: event.fields });
  const target = $derived(eventKey(index, 'target')), action = $derived(eventKey(index, 'action'));
</script>

{#if type}
  {@const { on, fields = [], issue } = type}
  {@const shared = issue === undefined ? [] : [eventKey(index, issue)]}
  <fieldset aria-label={name}>
    <legend class="sr-only">{name}</legend>
    <NumberField {study} event={at} field="time" label={`${name} time (s)`} min="0" max={durationOf(study.value)} />
    <select id={fieldId(action)} aria-label={`${name} action`} value={event.type} onchange={e => study.setType(index, e.currentTarget.value)}>
      {#each Object.entries(eventTypes) as [type, { label }] (type)}<option value={type}>{label}</option>{/each}
    </select>
    <div class="target">
      <EntryPicker opened={study.opened} of={on.of} plural={on.plural} selected={study.target(index)} unresolved={String(event.target ?? 'Unspecified')}
        id={fieldId(target)} label={`${name} ${on.label.toLowerCase()}`} describedby={describing(study, target)}
        onselect={id => study.setTarget(index, id)} />
      <span class="sr-only" id={issueId(target)}>{study.issueAt(target)}</span>
    </div>
    <button type="button" class="c-icon-btn remove" aria-label={`Remove event ${index + 1}`} title="Remove event" onclick={onremove}><Icon name="close" /></button>
    {#each fields as { key, label, unit } (key)}
      <div class="c-field" title={`${label} (${unit})`}>
        <label for={fieldId(eventKey(index, key))}>{key}</label>
        <NumberField {study} event={at} field={key} label={`${key} ${unit}, event ${index + 1} ${label}`} also={shared} />
        <span class="c-field__suffix" aria-hidden="true">{unit}</span>
      </div>
    {/each}
    {#each shared as key (key)}<span class="sr-only" id={issueId(key)}>{study.issueAt(key)}</span>{/each}
  </fieldset>
{:else}
  <div class="property-row" style:--property-columns="minmax(0, 1fr) auto">
    <span>{name}{event.type ? ` (${event.type})` : ''}</span>
    <button type="button" class="c-icon-btn remove" aria-label={`Remove event ${index + 1}`} title="Remove event" onclick={onremove}><Icon name="close" /></button>
  </div>
{/if}

<style>
  /* One line under the heads of the list, and one for what else it takes, under its action and its element. */
  fieldset { position: relative; grid-template-columns: var(--event-columns); gap: var(--spacing-xs) var(--spacing-compact); }
  .target { min-width: 0; }
  fieldset > .remove { grid-area: 1 / 4; }
  .remove { align-self: center; color: var(--color-text-3); }
  .remove + .c-field { grid-column-start: 2; }
  .c-field > label { color: var(--color-text-3); }
  @container settings (max-width: 20rem) {
    fieldset > .remove { grid-area: 1 / 3; }
    .target { grid-area: 2 / 1 / auto / 3; }
    .remove + .c-field { grid-column-start: 1; }
  }
</style>
