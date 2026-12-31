<script lang="ts">
  import { eventTypes, issueLabel } from 'formats';
  import type { ComponentProps, Snippet } from 'svelte';
  import { getNotices, mark } from 'ui';
  import DockPanel from 'ui/DockPanel.svelte';
  import Icon from 'ui/Icon.svelte';
  import type { StudyEditor } from './editor.svelte.js';
  import EventRow from './EventRow.svelte';
  import { addEventMark, eventKey, fieldAt, fieldId, focusField } from './fields.js';
  import type { MonitorPlan } from './plan.svelte.js';
  import Recording from './Recording.svelte';
  import SolverFields from './SolverFields.svelte';

  let { study, plan, runner, active, side, collapsed = $bindable(false), ...dock }: {
    study: StudyEditor; plan: MonitorPlan;
    /** What runs it. */
    runner: Snippet;
    /** Whether its tab is the one shown: only then is it said what is wrong with the settings. */
    active: boolean; collapsed?: boolean;
  } & Pick<ComponentProps<typeof DockPanel>, 'side' | 'movable' | 'onmove' | 'onclose'> = $props();
  const additions = Object.entries(eventTypes).filter(([, type]) => type.add);
  const megabytes = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });

  const shown = $derived(active && !(collapsed && side === 'bottom'));
  getNotices().watch(() => shown ? study.issues.map(issueLabel).join('\n') : '', () => {
    const [issue] = study.issues;
    return issue ? { action: { label: 'Show field', run: () => { void focusField(fieldAt(study, issue.path)); } } } : {};
  });
  async function add(type: string) {
    const index = study.addEvent(type);
    if (index !== undefined) await focusField(eventKey(index, 'time'));
  }
  async function remove(index: number) {
    study.removeEvent(index);
    const { length } = study.events;
    await focusField(length ? eventKey(Math.min(index, length - 1), 'time') : 'events');
  }
</script>

<DockPanel {...dock} label="Config" {side} bind:collapsed>
  <div class="c-toolbar"><SolverFields {study} group="Run" />{@render runner()}</div>
  <div class="form property-list c-scroll-region">
    <div class="sections">
      <div role="group" aria-label="Events">
        <div class="property-heading"><h3>Events</h3><div class="actions">
          {#each additions as [type, { add: label, icon }], i (type)}
            <button id={i ? undefined : fieldId('events')} type="button" class="c-icon-btn" aria-label={label} title={label}
              disabled={!study.canAdd(type)} onclick={() => add(type)} {@attach mark(addEventMark(type))}><Icon name={icon} /></button>
          {/each}
          <button type="button" class="c-icon-btn" aria-label="Order events by time" title="Order events by time"
            disabled={!study.events.length || !study.events.every(event => event.editable)} onclick={() => study.sortEvents()}><Icon name="sort" /></button>
        </div></div>
        {#if study.eventsIssue}<p role="alert">{study.eventsIssue}</p>
        {:else if !study.events.length}<p class="property-empty">No scheduled events</p>{/if}
        <div class="events">
          {#if study.events.length}<div class="heads" aria-hidden="true"><span>Time<span class="field-unit">s</span></span><span>Action</span><span class="element">Element</span></div>{/if}
          {#each study.events as event, index (index)}<EventRow {study} {event} {index} onremove={() => remove(index)} />{/each}
        </div>
      </div>
      <div role="group" aria-label="Signals">
        <div class="property-heading"><h3>Signals</h3>
          <output aria-label="Estimated memory needed" title="Estimated memory needed">{#if plan.bytes !== null}{megabytes.format(plan.bytes / 1_000_000)} MB{/if}</output></div>
        <SolverFields {study} group="Signals" />
        <Recording {plan} />
      </div>
      <div role="group" aria-label="Integration">
        <div class="property-heading"><h3>Integration</h3></div>
        <SolverFields {study} group="Integration" />
      </div>
    </div>
  </div>
</DockPanel>

<style>
  .c-toolbar { justify-content: space-between; }
  .c-toolbar > :global(.property-row) { display: flex; gap: var(--spacing-sm); min-height: 0; padding: 0; }
  .c-toolbar :global(.property-control) { inline-size: 5.5rem; }
  /* The gutter its scroll bar keeps is part of its right edge. */
  .form { flex: 1; padding: 0 var(--spacing-2xs) var(--spacing-lg) var(--spacing-md); }
  @media (any-pointer: coarse) { .form { padding-inline-end: var(--spacing-md); scrollbar-gutter: auto; } }
  .sections { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--spacing-md); align-items: start; }
  .sections > * { min-width: 0; container: settings / inline-size; }
  @container property-sheet (min-width: 64rem) {
    .sections { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--spacing-xl); }
  }
  .actions { display: flex; align-items: center; gap: var(--spacing-xs); }
  /* The events are a table: heads once, and a line each. */
  .events { --event-columns: 4.5rem minmax(0, 1fr) minmax(0, 1fr) var(--control-height); display: grid; gap: var(--spacing-xs); }
  .heads { display: grid; grid-template-columns: var(--event-columns); gap: var(--spacing-compact); color: var(--color-text-3); font: var(--type-caption); }
  @container settings (max-width: 20rem) {
    .events { --event-columns: minmax(0, 1fr) minmax(0, 1fr) var(--control-height); }
    .element { display: none; }
  }
  output { color: var(--color-text-3); font: var(--type-compact); font-variant-numeric: tabular-nums; }
</style>
