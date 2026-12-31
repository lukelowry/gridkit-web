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
  <fieldset class="event" aria-label={name}>
    <legend class="sr-only">{name}</legend>
    <div class="event-row">
      <div class="event-field event-time">
        <label for={fieldId(eventKey(index, 'time'))}>Time<span class="field-unit">s</span></label>
        <NumberField {study} event={at} field="time" label={`${name} time (s)`} min="0" max={durationOf(study.value)} />
      </div>
      <div class="event-field event-action">
        <label for={fieldId(action)}>Action</label>
        <select id={fieldId(action)} aria-label={`${name} action`} value={event.type} onchange={e => study.setType(index, e.currentTarget.value)}>
          {#each Object.entries(eventTypes) as [type, { label }] (type)}<option value={type}>{label}</option>{/each}
        </select>
      </div>
      <div class="event-field event-target">
        <label for={fieldId(target)}>{on.label}</label>
        <EntryPicker opened={study.opened} of={on.of} plural={on.plural} selected={study.target(index)} unresolved={String(event.target ?? 'Unspecified')}
          id={fieldId(target)} label={`${name} ${on.label.toLowerCase()}`} describedby={describing(study, target)}
          onselect={id => study.setTarget(index, id)} />
        <span class="sr-only" id={issueId(target)}>{study.issueAt(target)}</span>
      </div>
      <button type="button" class="c-icon-btn event-remove" aria-label={`Remove event ${index + 1}`} title="Remove event"
        onclick={onremove}><Icon name="close" /></button>
    </div>
    {#if fields.length}
      <div class="impedance">
        {#each fields as { key, label, unit } (key)}
          <div class="event-field">
            <label for={fieldId(eventKey(index, key))}>{key}<span class="field-unit">{unit}</span></label>
            <NumberField {study} event={at} field={key} label={`${key} ${unit}, event ${index + 1} ${label}`} also={shared} />
          </div>
        {/each}
      </div>
      {#each shared as key (key)}<span class="sr-only" id={issueId(key)}>{study.issueAt(key)}</span>{/each}
    {/if}
  </fieldset>
{:else}
  <div class="property-row">
    <span>{name}{event.type ? ` (${event.type})` : ''}</span>
    <button type="button" class="c-icon-btn" aria-label={`Remove event ${index + 1}`} title="Remove event" onclick={onremove}><Icon name="close" /></button>
  </div>
{/if}

<style>
  fieldset { min-width: 0; gap: 0; }
  .event { padding: var(--spacing-sm) 0 var(--spacing-md); border-bottom: 1px solid var(--color-divider); container: event / inline-size; }
  .event-row {
    display: grid;
    grid-template-columns: 6rem 9rem minmax(0, 14rem) var(--control-height);
    grid-auto-rows: auto;
    gap: var(--spacing-xs) var(--spacing-sm);
    align-items: start;
  }
  .event-field {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--spacing-xs);
    min-width: 0;
  }
  .event-field > label { font: var(--type-caption); color: var(--color-text-2); }
  .event-field > :global(:is(input, select)) { width: 100%; min-width: 0; }
  .event-row > .event-field { grid-row: 1 / span 2; grid-template-rows: subgrid; align-self: stretch; }
  .event-row > .event-time { grid-column: 1; }
  .event-row > .event-action { grid-column: 2; }
  .event-row > .event-target { grid-column: 3; }
  .event-row > .event-field > label { grid-row: 1; }
  .event-row > .event-field > :global(:is(input, select, .popover-anchor)) { grid-row: 2; }
  .event-remove { grid-column: 4; grid-row: 2; align-self: start; margin: 0; }
  .impedance { display: grid; grid-template-columns: repeat(2, 6rem); gap: var(--spacing-sm); margin-top: var(--spacing-sm); }
  @container event (max-width: 520px) {
    .event-row { grid-template-columns: 6rem minmax(0, 1fr) var(--control-height); }
    .event-row > .event-target { grid-column: 1 / 3; grid-row: 3 / span 2; }
    .event-remove { grid-column: 3; }
  }
  @container event (max-width: 15rem) {
    .event-row { grid-template-columns: minmax(0, 1fr) var(--control-height); }
    .event-row > .event-time { max-width: 7rem; }
    .event-row > .event-action { grid-column: 1 / -1; grid-row: 3 / span 2; }
    .event-row > .event-target { grid-column: 1 / -1; grid-row: 5 / span 2; }
    .event-remove { grid-column: 2; }
    .impedance { grid-template-columns: repeat(2, minmax(0, 6rem)); }
  }
</style>
