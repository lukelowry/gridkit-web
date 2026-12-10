<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import { record } from '@gridkit/library';
  import type { CaseSession } from '../app/session.svelte.js';
  import { errorMessage } from '../ui/errors.js';
  import { announce, clearNotice, notify, watchNotice } from '../ui/toasts.svelte.js';
  import { labelOf } from '../domain/entries.js';
  import { caseTable, type OpenCase } from '../case/open-case.js';
  import type { CaseRequests } from '../case/protocol.js';
  import {
    actionTime, editableEvent, eventFor, parseSolverFile, withEvent, type EventType,
  } from '@gridkit/library/gridkit';
  import { eventActions, initialization, issueLabel, solverFields } from './solver-fields.js';
  import Icon from '../ui/Icon.svelte';
  import EntryPicker from '../table/EntryPicker.svelte';
  let { session, opened, disabled = false, onvalid }: {
    session: CaseSession; opened: OpenCase; disabled?: boolean; onvalid: (valid: boolean | null) => void;
  } = $props();
  const id = $props.id();
  const model = $derived(opened.document), value = $derived(session.study);
  const events: unknown[] = $derived(Array.isArray(value.events) ? value.events : []);
  const canAdd = $derived(value.events === undefined || Array.isArray(value.events));
  const busChoices = $derived(caseTable(opened, { name: 'events', group: 'buses' }));
  const branchChoices = $derived(caseTable(opened, { name: 'events', group: 'branches' }));
  const request = $derived({ opened, study: $state.snapshot(value) });
  let checked = $state.raw<{ request: typeof request; result: CaseRequests['study']['result'] }>();
  const result = $derived(checked?.request === request ? checked.result : undefined);
  const issues = $derived(result?.issues ?? []);
  $effect(() => {
    const current = request, abort = new AbortController();
    async function validate() {
      try {
        const result = await current.opened.ask('study', { study: current.study }, abort.signal);
        if (!abort.signal.aborted) checked = { request: current, result };
      } catch (error) {
        if (!abort.signal.aborted) checked = { request: current, result: { selected: [], issues: [
          { path: [], message: errorMessage(error, 'Could not validate solver settings.') },
        ] } };
      }
    }
    void validate();
    return () => abort.abort();
  });
  const errors = $derived(new Map(issues.map(issue => [issue.path.join('.'), issue.message])));
  let jsonText = $state<string | null>(null);
  let jsonError = $state('');
  let jsonValue = JSON.stringify(untrack(() => value));
  const json = $derived(jsonText ?? JSON.stringify(value, null, 2));
  let jsonOpen = $state(false);
  let picker: HTMLInputElement;
  $effect(() => onvalid(!jsonError));
  watchNotice(() => jsonError || issues.map(issueLabel).join('\n'), () => ({ action: { label: 'Show field', run: () => { void focusIssue(); } } }));
  $effect(() => {
    const next = JSON.stringify(value);
    untrack(() => { if (next !== jsonValue) { jsonText = null; jsonError = ''; jsonValue = next; } });
  });
  const basicFields = solverFields.filter(field => !field.group);
  const integrationFields = solverFields.filter(field => field.group);
  const controlId = (key: string) => `${id}-${key}`;
  function numberOf(value: unknown) { return typeof value === 'number' ? value : undefined; }
  function setField(object: Record<string, unknown>, key: string, next: number | string | null | undefined) {
    if (next == null || next === '') delete object[key];
    else object[key] = next;
  }
  const description = (key: string) => errors.has(key) ? `${controlId(key)}-error` : undefined;
  const eventKey = (index: number, field: string) => `events.${index}.${field}`;
  async function add(type: EventType) {
    const key = type.startsWith('fault') ? result?.bus : result?.branch;
    const row = key ? model.get(key) : undefined;
    if (!row) return;
    const time = actionTime(value), next = withEvent($state.snapshot(value), type, row);
    const index = next.events.findLastIndex(event => editableEvent(event) && event.type === type && event.time === time);
    session.updateStudy(next);
    await focusField(eventKey(index, 'time'));
  }
  async function remove(index: number) {
    events.splice(index, 1);
    const remaining = events.length;
    await focusField(remaining ? eventKey(Math.min(index, remaining - 1), 'time') : 'events');
  }
  function changeType(index: number, previous: Record<string, unknown>, oldType: EventType, type: EventType) {
    const fault = type.startsWith('fault');
    const key = (fault === oldType.startsWith('fault') ? result?.selected[index] : undefined) ?? (fault ? result?.bus : result?.branch);
    const changed = eventFor(type, 0, key ? model.get(key) : undefined);
    const next = { ...previous };
    for (const field of Object.keys(eventFor(oldType, 0))) if (!(field in changed)) delete next[field];
    for (const [field, val] of Object.entries(changed)) if (field !== 'time') next[field] = val;
    events[index] = next;
  }
  let importing: AbortController | undefined;
  onDestroy(() => importing?.abort());
  /** A file import also establishes the document Reset restores. */
  async function importFile(file: File) {
    importing?.abort();
    const pending = importing = new AbortController(), client = opened;
    try {
      if (file.size > 1 << 20) throw new Error('A solver file must be smaller than 1 MiB.');
      const next = parseSolverFile(await file.text());
      if (pending.signal.aborted || client !== opened) return;
      session.importStudy(next); jsonText = null; jsonError = ''; jsonValue = JSON.stringify(next);
      clearNotice('solver-settings'); void announce('Solver file imported.');
    } catch (cause) { if (!pending.signal.aborted && client === opened) notify(errorMessage(cause), { key: 'solver-settings' }); }
  }
  export function importSettings() { picker.click(); }
  export function reset() {
    importing?.abort();
    session.resetStudy(); jsonText = null; jsonError = '';
    clearNotice('solver-settings'); void announce('Solver settings reset.');
  }
  async function focusField(key: string) {
    if (key === 'json') jsonOpen = true;
    await tick();
    const target = window.document.getElementById(controlId(key.endsWith('.impedance') ? key.replace(/impedance$/, 'R') : key));
    target?.focus();
    target?.scrollIntoView({ block: 'nearest' });
  }
  export function focusIssue() {
    return focusField(jsonError ? 'json' : issues[0]?.path.join('.') ?? 'tmax');
  }
  function readJson(text: string) {
    jsonText = text;
    try { const next = parseSolverFile(text); session.updateStudy(next); jsonValue = JSON.stringify(next); jsonError = ''; }
    catch (cause) { jsonError = cause instanceof SyntaxError ? 'Enter valid JSON. Check quotes, commas, and braces.' : errorMessage(cause); }
  }
</script>

{#snippet errorFor(key: string)}
  <span class="sr-only" id={`${controlId(key)}-error`}>{errors.get(key) ?? ''}</span>
{/snippet}

{#snippet numberField(field: (typeof solverFields)[number])}
  <div class="property-row">
    <label for={controlId(field.key)}>{field.label}{#if field.unit}<span class="field-unit" id={`${controlId(field.key)}-unit`}>{field.unit}</span>{/if}</label>
    <div class="property-control property-field">
      <input id={controlId(field.key)} aria-label={field.label} type="number" step={field.step} min={field.min}
        max={field.key === 'max_order' ? 5 : undefined}
        placeholder={field.key in value ? 'See JSON' : 'Unspecified'}
        bind:value={() => numberOf(value[field.key]), next => setField(value, field.key, next)}
        aria-invalid={errors.has(field.key) || undefined}
        aria-describedby={[field.unit ? `${controlId(field.key)}-unit` : undefined, description(field.key)].filter(Boolean).join(' ') || undefined} />
      {@render errorFor(field.key)}
    </div>
  </div>
{/snippet}

<section class="solver-settings" aria-label="Solver settings">
  <input type="file" hidden accept=".json" aria-label="Import solver file" bind:this={picker}
    onchange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file) void importFile(file); }} />
  <fieldset class="solver-columns" {disabled}>
    <legend class="sr-only">Simulation settings</legend>
    <div class="solver-fields">
    <h3>Simulation</h3>
    {#each basicFields as field (field.key)}{@render numberField(field)}{/each}

    <div class="events-heading"><h3>Events</h3><div class="actions">
      <button id={controlId('events')} type="button" class="c-icon-btn" aria-label="Add bus fault" title="Add bus fault" disabled={!result?.bus || !canAdd} onclick={() => add('fault_on')}><Icon name="fault" /></button>
      <button type="button" class="c-icon-btn" aria-label="Add line opening" title="Add line opening" disabled={!result?.branch || !canAdd} onclick={() => add('out_of_service')}><Icon name="line-open" /></button>
      <button type="button" class="c-icon-btn" aria-label="Add line closing" title="Add line closing" disabled={!result?.branch || !canAdd} onclick={() => add('in_service')}><Icon name="line-close" /></button>
      <button type="button" class="c-icon-btn" aria-label="Order events by time" title="Order events by time" disabled={!events.length || !events.every(editableEvent)} onclick={() => { if (events.every(editableEvent)) events.sort((a, b) => a.time - b.time); }}><Icon name="sort" /></button>
    </div></div>
    {#if !canAdd}<p class="property-empty">Edit this event schedule in Solver JSON.</p>
    {:else if !events.length}<p class="property-empty">No scheduled events.</p>{/if}
    {#each events as item, index (index)}
      {@const event = record(item)}
      {@const type = event && typeof event.type === 'string' && Object.hasOwn(eventActions, event.type) ? event.type as EventType : null}
      {@const fault = type === 'fault_on' || type === 'fault_off'}
      {@const prefix = `events.${index}.`}
      {@const key = result?.selected[index]}
      {@const row = key ? model.get(key) : undefined}
      {@const selected = row ? labelOf(row) : undefined}
      {#if event && type}
      <fieldset class="event" aria-label={`Event ${index + 1}`}>
        <legend class="sr-only">Event {index + 1}</legend>
        <div class="event-row">
          <div class="event-field event-time">
            <label for={controlId(prefix + 'time')}>Time<span class="field-unit">s</span></label>
            <input id={controlId(prefix + 'time')} aria-label={`Event ${index + 1} time (s)`} type="number" step="any" min="0" max={typeof value.tmax === 'number' ? value.tmax : undefined} placeholder={'time' in event ? 'See JSON' : 'Unspecified'} bind:value={() => numberOf(event.time), next => setField(event, 'time', next)}
              aria-invalid={errors.has(prefix + 'time') || undefined} aria-describedby={description(prefix + 'time')} />
            {@render errorFor(prefix + 'time')}
          </div>
          <div class="event-field event-action">
            <label for={controlId(prefix + 'action')}>Action</label>
            <select id={controlId(prefix + 'action')} aria-label={`Event ${index + 1} action`} disabled={!result} value={event.type} onchange={e => changeType(index, event, type, e.currentTarget.value as EventType)}>
              {#each Object.entries(eventActions) as [type, action] (type)}<option value={type}>{action.label}</option>{/each}
            </select>
          </div>
          <div class="event-field event-target">
            <label for={controlId(prefix + (fault ? 'bus' : 'device'))}>{fault ? 'Bus' : 'Line'}</label>
            {#if fault}
              <EntryPicker {selected} source={busChoices} id={controlId(prefix + 'bus')} label={`Event ${index + 1} bus`} collectionLabel="Buses" unresolved={String(event.bus ?? 'Unspecified')}
                onselect={key => { event.bus = Number(model.get(key)!.value.number); }}
                invalid={errors.has(prefix + 'bus')} describedby={description(prefix + 'bus')} />
              {@render errorFor(prefix + 'bus')}
            {:else}
              <EntryPicker {selected} source={branchChoices} id={controlId(prefix + 'device')} label={`Event ${index + 1} line`} collectionLabel="Lines" unresolved={String(event.device ?? 'Unspecified')}
                onselect={key => { event.device = String(model.get(key)!.value.id); }}
                invalid={errors.has(prefix + 'device')} describedby={description(prefix + 'device')} />
              {@render errorFor(prefix + 'device')}
            {/if}
          </div>
          <button type="button" class="c-icon-btn event-remove" aria-label={`Remove event ${index + 1}`} title="Remove event"
            onclick={() => remove(index)}><Icon name="close" /></button>
        </div>
        {#if event.type === 'fault_on'}
          <div class="impedance">
            {#each ['R', 'X'] as field (field)}
              {@const key = eventKey(index, field)}
              <div class="event-field">
                <label for={controlId(key)}>{field}<span class="field-unit">p.u.</span></label>
                <input id={controlId(key)} aria-label={`${field} p.u., event ${index + 1} ${field === 'R' ? 'resistance' : 'reactance'}`} type="number" step="any"
                  placeholder={field in event ? 'See JSON' : 'Unspecified'} bind:value={() => numberOf(event[field]), next => setField(event, field, next)} aria-invalid={errors.has(key) || errors.has(prefix + 'impedance') || undefined}
                  aria-describedby={[description(key), description(prefix + 'impedance')].filter(Boolean).join(' ') || undefined} />
                {@render errorFor(key)}
              </div>
            {/each}
          </div>
          {@render errorFor(prefix + 'impedance')}
        {/if}
      </fieldset>
      {:else}
        <p>Event {index + 1}{typeof event?.type === 'string' ? ` (${event.type})` : ''} is editable in Solver JSON.</p>
      {/if}
    {/each}

    <section class="solver-section" aria-label="Integration">
      <h3>Integration</h3>
      {#each integrationFields as field (field.key)}{@render numberField(field)}{/each}
      <div class="property-row initialization"><label for={controlId(initialization.key)}>{initialization.label}</label><div class="property-control property-field">
        <select id={controlId(initialization.key)} value={typeof value.consistent_ic_type === 'string' ? value.consistent_ic_type : ''} onchange={e => setField(value, initialization.key, e.currentTarget.value)}>
          <option value="">{initialization.key in value && typeof value.consistent_ic_type !== 'string' ? 'See JSON' : 'Unspecified'}</option>
          {#if typeof value.consistent_ic_type === 'string' && !['y', 'ya_ydp', ''].includes(value.consistent_ic_type)}
            <option value={value.consistent_ic_type}>{value.consistent_ic_type}</option>
          {/if}
          <option value="ya_ydp">ya_ydp</option><option value="y">y</option>
        </select>
      </div></div>
    </section>
    </div>
    <section class="solver-json-panel" aria-label="Solver JSON panel">
      <h3 class="json-title">JSON</h3>
      <button type="button" class="json-toggle" aria-expanded={jsonOpen} aria-controls={controlId('json-content')} onclick={() => { jsonOpen = !jsonOpen; }}><Icon name={jsonOpen ? 'chevron' : 'next'} />JSON</button>
      <div class="json-content" class:open={jsonOpen} id={controlId('json-content')}>
      <label class="sr-only" for={controlId('json')}>Solver JSON</label>
      <textarea class="solver-json" id={controlId('json')} rows="12" maxlength={1 << 20} spellcheck="false" value={json}
        aria-invalid={!!jsonError || undefined} aria-describedby={jsonError ? controlId('json-error') : undefined}
        oninput={event => readJson(event.currentTarget.value)} onblur={() => { if (!jsonError) jsonText = null; }}></textarea>
      <span class="sr-only" id={controlId('json-error')}>{jsonError}</span>
      </div>
    </section>
  </fieldset>
</section>

<style>
  fieldset { min-width: 0; gap: 0; }
  .actions, .events-heading { display: flex; align-items: center; gap: var(--spacing-xs); }
  .events-heading { justify-content: space-between; flex-wrap: wrap; margin-top: 8px; }
  .events-heading h3 { margin: 0; white-space: nowrap; }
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
  .impedance { display: grid; grid-template-columns: repeat(2, 6rem); gap: var(--spacing-sm); margin-top: 8px; }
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
  .property-empty { margin: 4px 0; }
  /* Chosen in State, whose picker it opens, and shown as the header there shows it. */
  .solver-section { margin-top: 12px; }
  .solver-json { width: 100%; font-family: var(--font-mono); margin-top: 8px; min-height: 18rem; }
  .initialization select { text-overflow: ellipsis; }
  .solver-settings { display: flex; flex-direction: column; flex: 1; min-width: 0; }
  .solver-columns { display: block; flex: 1; }
  .solver-fields { min-width: 0; }
  .json-title { display: none; }
  .json-content { display: none; }
  .json-content.open { display: block; }
  .json-toggle { display: flex; align-items: center; gap: var(--spacing-sm); padding-inline: 0; }
  .solver-json-panel { margin-top: 12px; min-width: 0; }
  @container property-sheet (min-width: 832px) {
    .solver-columns { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--spacing-xl); align-items: stretch; }
    .solver-json-panel { display: flex; flex-direction: column; margin-top: 0; }
    .json-title { display: block; }
    .json-toggle { display: none; }
    .json-content, .json-content.open { display: flex; flex-direction: column; flex: 1; }
    .solver-json { flex: 1; resize: vertical; }
  }
</style>
