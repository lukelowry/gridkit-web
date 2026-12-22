<script lang="ts">
  import { labelOf, type Preferences } from 'workspace';
  import { getSession } from '../context.js';
  import EntryPicker from '../table/EntryPicker.svelte';
  import DockPanel from '../ui/DockPanel.svelte';
  import Icon from '../ui/Icon.svelte';
  import { tutorial } from '../ui/tutorial.js';
  import Recording from './Recording.svelte';
  import SolverFields from './SolverFields.svelte';
  import { fieldId, fieldIssues, focusField, issueId, numberOf } from './fields.svelte.js';

  let { side, movable, collapsed = $bindable(false), onclose }: {
    side: Preferences['dockSide']; movable: boolean; collapsed?: boolean; onclose: () => void;
  } = $props();
  const session = getSession(), { study } = session;
  const eventActions = study.format.schedule.actions;
  const additions = Object.entries(eventActions).filter(([, action]) => action.add);
  const duration = $derived(study.format.duration(study.value));
  const opened = session.case;
  const model = $derived(opened.document);
  const events = $derived(study.events);
  const canAdd = $derived(!study.eventScheduleError);
  const busChoices = $derived(opened.table({ name: 'events', group: 'buses' }));
  const branchChoices = $derived(opened.table({ name: 'events', group: 'branches' }));
  const result = $derived(study.check);
  const issues = fieldIssues(study);
  const eventKey = (index: number, field: string) => `events.${index}.${field}`;
  async function add(type: string) {
    const index = study.addEvent(type);
    if (index !== undefined) await focusField(eventKey(index, 'time'));
  }
  async function remove(index: number) {
    study.removeEvent(index);
    const remaining = events.length;
    await focusField(remaining ? eventKey(Math.min(index, remaining - 1), 'time') : 'events');
  }
</script>

{#snippet issueAt(key: string)}
  <span class="sr-only" id={issueId(key)}>{issues.at(key)}</span>
{/snippet}

<DockPanel label="Config" {side} {movable} bind:collapsed {onclose}>
  <div class="form property-list c-scroll-region">
    <div class="sections">
      <div role="group" aria-label="Events">
        <div class="property-heading"><h3>Events</h3><div class="actions">
          {#each additions as [type, action], i (type)}
            <button id={i ? undefined : fieldId('events')} type="button" class="c-icon-btn" aria-label={action.add}
              title={action.add} disabled={!result?.[action.target] || !canAdd} onclick={() => add(type)}
              {@attach type === 'fault_on' && tutorial('fault')}><Icon name={action.icon} /></button>
          {/each}
          <button type="button" class="c-icon-btn" aria-label="Order events by time" title="Order events by time"
            disabled={!events.length || !events.every(event => event.editable)} onclick={() => study.sortEvents()}><Icon name="sort" /></button>
        </div></div>
        {#if study.eventScheduleError}<p role="alert">{study.eventScheduleError}</p>
        {:else if !events.length}<p class="property-empty">No scheduled events.</p>{/if}
        {#each events as event, index (index)}
          {@const type = Object.hasOwn(eventActions, event.type) ? event.type : null}
          {@const action = type ? eventActions[type] : undefined}
          {@const prefix = `events.${index}.`}
          {@const key = result?.selected[index]}
          {@const row = key ? model.get(key) : undefined}
          {@const selected = row ? labelOf(row) : undefined}
          {#if type && action}
            {@const target = 'target'}
            {@const bus = action.target === 'bus'}
            <fieldset class="event" aria-label={`Event ${index + 1}`}>
              <legend class="sr-only">Event {index + 1}</legend>
              <div class="event-row">
                <div class="event-field event-time">
                  <label for={fieldId(prefix + 'time')}>Time<span class="field-unit">s</span></label>
                  <input id={fieldId(prefix + 'time')} aria-label={`Event ${index + 1} time (s)`} type="number" step="any" min="0" max={duration}
                    placeholder={'time' in event.fields ? 'Invalid' : 'Unspecified'}
                    bind:value={() => numberOf(event.time), next => study.setField('time', next, index)}
                    aria-invalid={issues.has(prefix + 'time') || undefined} aria-describedby={issues.describes(prefix + 'time')} />
                  {@render issueAt(prefix + 'time')}
                </div>
                <div class="event-field event-action">
                  <label for={fieldId(prefix + 'action')}>Action</label>
                  <select id={fieldId(prefix + 'action')} aria-label={`Event ${index + 1} action`} disabled={!result} value={event.type}
                    onchange={e => study.changeEventType(index, type, e.currentTarget.value)}>
                    {#each Object.entries(eventActions) as [type, action] (type)}<option value={type}>{action.label}</option>{/each}
                  </select>
                </div>
                <div class="event-field event-target">
                  <label for={fieldId(prefix + target)}>{bus ? 'Bus' : 'Line'}</label>
                  <EntryPicker {selected} source={bus ? busChoices : branchChoices} id={fieldId(prefix + target)}
                    label={`Event ${index + 1} ${bus ? 'bus' : 'line'}`} collectionLabel={bus ? 'Buses' : 'Lines'}
                    unresolved={String(event.target ?? 'Unspecified')} onselect={key => { study.chooseEventElement(index, key); }}
                    invalid={issues.has(prefix + target)} describedby={issues.describes(prefix + target)} />
                  {@render issueAt(prefix + target)}
                </div>
                <button type="button" class="c-icon-btn event-remove" aria-label={`Remove event ${index + 1}`} title="Remove event"
                  onclick={() => remove(index)}><Icon name="close" /></button>
              </div>
              {#if action.fields?.length}
                <div class="impedance">
                  {#each action.fields as { key: field, label, unit, issue } (field)}
                    {@const key = eventKey(index, field)}
                    <div class="event-field">
                      <label for={fieldId(key)}>{field}<span class="field-unit">{unit}</span></label>
                      <input id={fieldId(key)} aria-label={`${field} ${unit}, event ${index + 1} ${label}`} type="number" step="any"
                        placeholder={field in event.fields ? 'Invalid' : 'Unspecified'}
                        bind:value={() => numberOf(event.fields[field]), next => study.setField(field, next, index)}
                        aria-invalid={issues.has(key) || issues.has(prefix + issue) || undefined}
                        aria-describedby={[issues.describes(key), issues.describes(prefix + issue)].filter(Boolean).join(' ') || undefined} />
                      {@render issueAt(key)}
                    </div>
                  {/each}
                </div>
                {#each [...new Set(action.fields.map(field => field.issue))] as issue (issue)}{@render issueAt(prefix + issue)}{/each}
              {/if}
            </fieldset>
          {:else}
            <div class="property-row">
              <span>Event {index + 1}{event.type ? ` (${event.type})` : ''}</span>
              <button type="button" class="c-icon-btn" aria-label={`Remove event ${index + 1}`} title="Remove event"
                onclick={() => remove(index)}><Icon name="close" /></button>
            </div>
          {/if}
        {/each}
      </div>
      <div role="group" aria-label="Results">
        <div class="property-heading"><h3>Results</h3></div>
        <Recording />
      </div>
      <div role="group" aria-label="Integration">
        <div class="property-heading"><h3>Integration</h3></div>
        <SolverFields group="Integration" />
      </div>
    </div>
  </div>
</DockPanel>

<style>
  .form { flex: 1; padding: var(--spacing-xs) var(--spacing-md) var(--spacing-md); }
  .sections { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--spacing-md); align-items: start; }
  .sections > * { min-width: 0; container: settings / inline-size; }
  @container property-sheet (min-width: 64rem) {
    .sections { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--spacing-xl); }
  }
  fieldset { min-width: 0; gap: 0; }
  .actions { display: flex; align-items: center; gap: var(--spacing-xs); }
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
  .event-field input, .event-field select { width: 100%; min-width: 0; }
  .event-row > .event-field { grid-row: 1 / span 2; grid-template-rows: subgrid; align-self: stretch; }
  .event-row > .event-time { grid-column: 1; }
  .event-row > .event-action { grid-column: 2; }
  .event-row > .event-target { grid-column: 3; }
  .event-row > .event-field > label { grid-row: 1; }
  .event-row > .event-field > input,
  .event-row > .event-field > select,
  .event-row > .event-field > :global(.popover-anchor) { grid-row: 2; }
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
  .property-empty { margin: var(--spacing-xs) 0; }
</style>
