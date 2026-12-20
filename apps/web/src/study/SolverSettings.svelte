<script lang="ts">
  import { tick } from 'svelte';
  import { labelOf } from 'workspace';
  import { getSession, getWorkspace } from '../context.js';
  import Icon from '../ui/Icon.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import EntryPicker from '../table/EntryPicker.svelte';
  import { step } from '../ui/tutorial.js';
  const session = getSession(), workspace = getWorkspace(), { solvers } = workspace;
  const id = $props.id();
  // Solver shows only while a case is open.
  const { study } = session;
  const { schedule, initialization, fields: solverFields } = study.format;
  const eventActions = schedule.actions;
  const additions = Object.entries(eventActions).filter(([, action]) => action.add);
  const duration = $derived(study.format.duration(study.value));
  const opened = session.case;
  const model = $derived(opened.document), value = $derived(study.value);
  const initial = $derived(value[initialization.key]);
  const events = $derived(study.events);
  const canAdd = $derived(!study.eventScheduleError);
  const jsonError = $derived(study.jsonError || study.eventScheduleError);
  const busChoices = $derived(opened.table({ name: 'events', group: 'buses' }));
  const branchChoices = $derived(opened.table({ name: 'events', group: 'branches' }));
  const result = $derived(study.check);
  const issues = $derived(study.issues);
  const errors = $derived(new Map(issues.map(issue => [issue.path.join('.'), issue.message])));
  let jsonOpen = $state(false);
  let picker: HTMLInputElement;
  workspace.notices.watch(() => study.jsonError || issues.map(study.format.issueLabel).join('\n'),
    () => ({ action: { label: 'Show field', run: () => { void focusIssue(); } } }));
  const basicFields = solverFields.filter(field => !field.group);
  const integrationFields = solverFields.filter(field => field.group);
  const runtime = (ms: number) => ms < 1000 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(2) + ' s';
  const controlId = (key: string) => `${id}-${key}`;
  function numberOf(value: unknown) { return typeof value === 'number' ? value : undefined; }
  const description = (key: string) => errors.has(key) ? `${controlId(key)}-error` : undefined;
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
  export function importSettings() { picker.click(); }
  async function focusField(key: string) {
    if (key === 'json') jsonOpen = true;
    await tick();
    const issue = key.split('.');
    if (issue[0] === 'events') {
      const type = events[Number(issue[1])]?.type;
      const field = typeof type === 'string' && eventActions[type]?.fields?.find(field => field.issue === issue[2]);
      if (field) key = eventKey(Number(issue[1]), field.key);
    }
    const target = window.document.getElementById(controlId(key));
    target?.focus();
    target?.scrollIntoView({ block: 'nearest' });
  }
  export function focusIssue() {
    const issue = issues[0];
    return focusField(jsonError || issue?.path.length === 0 ? 'json' : issue?.path.join('.') ?? solverFields[0]?.key ?? 'json');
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
        max={field.max}
        placeholder={field.key in value ? 'See JSON' : 'Unspecified'}
        bind:value={() => numberOf(value[field.key]), next => study.setField(field.key, next)}
        aria-invalid={errors.has(field.key) || undefined}
        aria-describedby={[field.unit ? `${controlId(field.key)}-unit` : undefined, description(field.key)].filter(Boolean).join(' ') || undefined} />
      {@render errorFor(field.key)}
    </div>
  </div>
{/snippet}

<section class="solver-settings" aria-label="Solver settings">
  <input type="file" hidden accept=".json" aria-label="Import solver file" bind:this={picker}
    onchange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file) void study.importFile(file); }} />
  <fieldset class="solver-columns">
    <legend class="sr-only">Simulation settings</legend>
    <div class="solver-fields">
    <fieldset disabled={!!study.jsonError}>
    <h3>Simulation</h3>
    {#each basicFields as field (field.key)}{@render numberField(field)}{/each}

    <div class="section-heading"><h3>Events</h3><div class="actions">
      {#each additions as [type, action], i (type)}
        <button id={i ? undefined : controlId('events')} type="button" class="c-icon-btn" aria-label={action.add}
          title={action.add} disabled={!result?.[action.target] || !canAdd} onclick={() => add(type)}
          {@attach type === 'fault_on' && step('fault')}><Icon name={action.icon} /></button>
      {/each}
      <button type="button" class="c-icon-btn" aria-label="Order events by time" title="Order events by time" disabled={!events.length || !events.every(event => event.editable)} onclick={() => study.sortEvents()}><Icon name="sort" /></button>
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
            <label for={controlId(prefix + 'time')}>Time<span class="field-unit">s</span></label>
            <input id={controlId(prefix + 'time')} aria-label={`Event ${index + 1} time (s)`} type="number" step="any" min="0" max={duration} placeholder={'time' in event.fields ? 'See JSON' : 'Unspecified'} bind:value={() => numberOf(event.time), next => study.setField('time', next, index)}
              aria-invalid={errors.has(prefix + 'time') || undefined} aria-describedby={description(prefix + 'time')} />
            {@render errorFor(prefix + 'time')}
          </div>
          <div class="event-field event-action">
            <label for={controlId(prefix + 'action')}>Action</label>
            <select id={controlId(prefix + 'action')} aria-label={`Event ${index + 1} action`} disabled={!result} value={event.type} onchange={e => study.changeEventType(index, type, e.currentTarget.value)}>
              {#each Object.entries(eventActions) as [type, action] (type)}<option value={type}>{action.label}</option>{/each}
            </select>
          </div>
          <div class="event-field event-target">
            <label for={controlId(prefix + target)}>{bus ? 'Bus' : 'Line'}</label>
            <EntryPicker {selected} source={bus ? busChoices : branchChoices} id={controlId(prefix + target)}
              label={`Event ${index + 1} ${bus ? 'bus' : 'line'}`} collectionLabel={bus ? 'Buses' : 'Lines'}
              unresolved={String(event.target ?? 'Unspecified')} onselect={key => { study.chooseEventElement(index, key); }}
              invalid={errors.has(prefix + target)} describedby={description(prefix + target)} />
            {@render errorFor(prefix + target)}
          </div>
          <button type="button" class="c-icon-btn event-remove" aria-label={`Remove event ${index + 1}`} title="Remove event"
            onclick={() => remove(index)}><Icon name="close" /></button>
        </div>
        {#if action.fields?.length}
          <div class="impedance">
            {#each action.fields as { key: field, label, unit, issue } (field)}
              {@const key = eventKey(index, field)}
              <div class="event-field">
                <label for={controlId(key)}>{field}<span class="field-unit">{unit}</span></label>
                <input id={controlId(key)} aria-label={`${field} ${unit}, event ${index + 1} ${label}`} type="number" step="any"
                  placeholder={field in event.fields ? 'See JSON' : 'Unspecified'} bind:value={() => numberOf(event.fields[field]), next => study.setField(field, next, index)} aria-invalid={errors.has(key) || errors.has(prefix + issue) || undefined}
                  aria-describedby={[description(key), description(prefix + issue)].filter(Boolean).join(' ') || undefined} />
                {@render errorFor(key)}
              </div>
            {/each}
          </div>
          {#each [...new Set(action.fields.map(field => field.issue))] as issue (issue)}{@render errorFor(prefix + issue)}{/each}
        {/if}
      </fieldset>
      {:else}
        <p>Event {index + 1}{event.type ? ` (${event.type})` : ''} is editable in Solver JSON.</p>
      {/if}
    {/each}

    <section class="solver-section" aria-label={integrationFields[0]?.group ?? 'Settings'}>
      <h3>{integrationFields[0]?.group ?? 'Settings'}</h3>
      {#each integrationFields as field (field.key)}{@render numberField(field)}{/each}
      <div class="property-row initialization"><label for={controlId(initialization.key)}>{initialization.label}</label><div class="property-control property-field">
        <select id={controlId(initialization.key)} value={typeof initial === 'string' ? initial : ''}
          aria-invalid={errors.has(initialization.key) || undefined} aria-describedby={description(initialization.key)} onchange={e => study.setField(initialization.key, e.currentTarget.value)}>
          <option value="">{initialization.key in value && typeof initial !== 'string' ? 'See JSON' : 'Unspecified'}</option>
          {#if typeof initial === 'string' && initial && !initialization.options.includes(initial)}
            <option value={initial}>{initial}</option>
          {/if}
          {#each initialization.options as option (option)}<option value={option}>{option}</option>{/each}
        </select>
        {@render errorFor(initialization.key)}
      </div></div>
    </section>

    </fieldset>
    <section class="solver-section" aria-label="Validation">
      <div class="section-heading solver-heading">
        <h3>Validation</h3>
        <span class="solver-status">Status</span>
        <span class="runtime">Runtime</span>
      </div>
      {#each solvers.all as target, i (target.choice.address)}
        {@const { choice, connection } = target}
        {@const id = controlId('solver-' + i)}
        {@const ended = connection.status === 'ended'}
        {@const execution = session.simulation.run?.executions.find(e => e.solver.address === choice.address)}
        {@const busy = execution?.busy}
        {@const status = execution?.status}
        {@const issue = execution && !ended ? execution.error : connection.error}
        {@const complete = status?.state === 'completed' && !issue}
        {@const label = ended ? 'Unavailable. ' + issue
          : issue ? (execution ? 'Failed. ' : 'Offline. ') + issue
          : status?.state === 'reconnecting' ? 'Reconnecting'
          : status?.state === 'receiving' ? 'Receiving results'
          : busy ? (status?.state === 'preparing' ? 'Preparing' : 'Running')
          : complete ? 'Completed' : status?.state === 'cancelled' ? 'Cancelled'
          : connection.pending ? 'Connecting' : 'Not simulated'}
        {@const time = execution?.elapsed !== undefined ? runtime(execution.elapsed)
          : busy && status?.progress?.rows ? status.progress.range[1].toFixed(2) + ' s' : null}
        <div class={['property-row solver-row', { ended }]}>
          <label title={choice.address}>
            <input type="checkbox" aria-label={'Include ' + choice.name + ' in Run'}
              checked={session.included(target)} disabled={ended || session.simulation.busy}
              onchange={event => session.include(target, event.currentTarget.checked)} />
            <bdi>{choice.name}</bdi>
          </label>
          <span class={['solver-status', { complete, issue }]} id={id + '-status'} role="img" aria-label={label} title={label}>
            <Icon name={busy ? 'timer' : complete ? 'check' : 'missing'} />
          </span>
          <span class="runtime" id={id + '-runtime'} title={time ? (busy ? 'Simulation time' : 'Solver runtime') : undefined}>
            {time ?? '—'}
          </span>
          {#if ended && solvers.added.includes(target)}
            <IconButton label={'Remove ' + choice.name} icon="remove" title="Remove solver"
              disabled={solvers.disabled} onclick={() => solvers.remove(target)} />
          {:else}
            <IconButton label={(busy ? 'Stop ' : 'Run ') + choice.name} icon={busy ? 'stop' : 'play'}
              aria-describedby={id + '-status' + (time ? ' ' + id + '-runtime' : '')}
              title={busy ? 'Stop ' + choice.name : (ended && connection.error) || session.studyBlocker || 'Run only ' + choice.name}
              disabled={!busy && (ended || !!session.studyBlocker)}
              onclick={() => { if (execution?.busy) void execution.cancel(); else session.runStudy({ solver: target }); }} />
          {/if}
        </div>
      {/each}
    </section>
    </div>
    <section class="solver-json-panel" aria-label="Solver JSON panel">
      <h3 class="json-title">JSON</h3>
      <button type="button" class="json-toggle" aria-expanded={jsonOpen} aria-controls={controlId('json-content')} onclick={() => { jsonOpen = !jsonOpen; }}><Icon name={jsonOpen ? 'chevron' : 'next'} />JSON</button>
      <div class={['json-content', { open: jsonOpen }]} id={controlId('json-content')}>
      <label class="sr-only" for={controlId('json')}>Solver JSON</label>
      <textarea class="solver-json" id={controlId('json')} rows="12" maxlength={1 << 20} spellcheck="false" value={study.json}
        aria-invalid={!!jsonError || undefined} aria-describedby={jsonError ? controlId('json-error') : undefined}
        oninput={event => { study.json = event.currentTarget.value; }} onblur={() => study.formatJson()}></textarea>
      <span class="sr-only" id={controlId('json-error')}>{jsonError}</span>
      </div>
    </section>
  </fieldset>
</section>

<style>
  fieldset { min-width: 0; gap: 0; }
  .actions, .section-heading { display: flex; align-items: center; gap: var(--spacing-xs); }
  .section-heading { justify-content: space-between; flex-wrap: wrap; margin-top: 8px; }
  .section-heading h3 { margin: 0; padding-block: 0; white-space: nowrap; }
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
  .solver-heading, .solver-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 3.5rem 5rem var(--control-height);
    align-items: center;
    gap: var(--spacing-sm);
  }
  .solver-heading span { font: var(--type-caption); color: var(--color-text-2); }
  .solver-row label { display: flex; min-width: 0; align-items: center; gap: var(--spacing-xs); }
  .solver-row bdi { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .ended > :is(label, span) { opacity: var(--opacity-disabled); }
  .solver-status { display: grid; place-items: center; color: var(--color-text-2); }
  .solver-status.complete { color: var(--color-success); }
  .solver-status.issue { color: var(--color-error); }
  .runtime { text-align: right; white-space: nowrap; }
  .solver-row .runtime { font: var(--type-control); font-variant-numeric: tabular-nums; }
  .solver-section { margin-top: 12px; }
  .solver-json { width: 100%; font-family: var(--font-mono); margin-top: 8px; min-height: 18rem; }
  .initialization select { text-overflow: ellipsis; }
  .solver-settings { display: flex; flex-direction: column; flex: 1; min-width: 0; }
  .solver-columns { display: block; flex: 1; }
  .solver-fields, .solver-fields > fieldset { display: block; min-width: 0; }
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
