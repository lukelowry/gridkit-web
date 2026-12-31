<script lang="ts">
  import { untrack } from 'svelte';
  import { labelOf, type OpenCase, type OpenState } from 'case';
  import { portsOf, type CaseIssue, type ElementRef, type JsonObject } from 'formats';
  import { getNotices, type IconName } from 'ui';
  import Dialog from 'ui/Dialog.svelte';
  import FieldValues from './FieldValues.svelte';
  import { fieldsOf } from './fields.js';
  import Icon from 'ui/Icon.svelte';
  import PropertySections from 'ui/PropertySections.svelte';

  let { opened, state: from, element, partition, onclose }: {
    opened: OpenCase;
    /** The state runs start from, once read, which gives this element its starting values. */
    state: OpenState | null;
    element: ElementRef;
    /** Where the partition puts it. */
    partition: string;
    onclose: () => void;
  } = $props();
  // The case as the dialog opened on it.
  const notices = getNotices(), document = untrack(() => opened.document);
  const row = untrack(() => document.get(element)!);
  const { collection } = row.ref, value = row.value;
  const { class: kind, label: identifier } = labelOf(row);
  /** Has `show` take what `read` answers, while the effect that calls this holds. */
  function reading<T>(read: (signal: AbortSignal) => Promise<T>, show: (value: T) => void) {
    const abort = new AbortController(), { signal } = abort;
    read(signal).then(value => { if (!signal.aborted) show(value); },
      error => { if (!signal.aborted && error.name !== 'AbortError') notices.notify(error.message); });
    return () => abort.abort();
  }
  let starting = $state.raw<JsonObject>();
  $effect(() => {
    starting = undefined;
    return from ? reading(signal => from.element(row.ref, signal), values => { starting = values; }) : undefined;
  });
  const definitions = untrack(() => document.ports({ collection, class: kind }));
  const metadata = untrack(() => document.fields({ collection, class: kind }));
  const name = collection !== 'devices' || typeof value.name === 'string' ? String(value.name ?? '') : undefined;
  const params = collection !== 'signals' ? fieldsOf(value.params, metadata, 'params.') : undefined;
  const start = $derived(from && collection !== 'signals'
    ? fieldsOf(starting, from.fields({ collection, class: kind }), 'state.') : []);
  const connections = portsOf(row);
  const ports = [...new Set([...Object.keys(definitions), ...Object.keys(connections)])].map(key => {
    const connection = connections[key];
    return { key, label: definitions[key]?.label ?? key,
      text: connection == null ? 'Not connected' : String(document.number(connection)) };
  });
  let completion = $state.raw<readonly CaseIssue[]>([]);
  $effect(() => reading(signal => opened.issues(row.ref, signal), issues => { completion = issues; }));
  const sections: readonly { id: string; label: string; icon: IconName }[] = $derived([
    { id: 'details', label: 'Details', icon: 'info' },
    ...(ports.length ? [{ id: 'connections', label: 'Connections', icon: 'network' as const }] : []),
    ...(params ? [{ id: 'parameters', label: 'Parameters', icon: 'parameters' as const }] : []),
    ...(start.length ? [{ id: 'state', label: 'State', icon: 'state' as const }] : []),
  ]);
  const id = $props.id();
</script>

<Dialog label={kind + ' ' + identifier} closeLabel="Close element" {onclose}>
  <div class="dialog-form">
    <PropertySections label="Element section" {sections}>
      <section data-section="details" aria-label="Details">
        <h3>Details</h3>
        {#if completion.length}
          <details class="c-details completion"><summary><Icon name="chevron" />Needs attention ({completion.length})</summary>
            <ul>{#each completion as issue, index (index)}<li>{issue.message}</li>{/each}</ul>
          </details>
        {/if}
        <div class="property-row"><label for={id + '-identifier'}>{collection === 'devices' ? 'ID' : 'Number'}</label><div class="property-control"><input id={id + '-identifier'} readonly value={identifier} /></div></div>
        <div class="property-row"><label for={id + '-class'}>Class</label><div class="property-control"><input id={id + '-class'} readonly value={kind} /></div></div>
        {#if partition}
          <dl class="property-row"><dt class="property-label">Partition</dt><dd>{partition}</dd></dl>
        {/if}
        {#if name !== undefined}<div class="property-row"><label for={id + '-name'}>Name</label><div class="property-control"><input id={id + '-name'} aria-label="Element name" readonly value={name} /></div></div>{/if}
      </section>
      {#if ports.length}
        <section data-section="connections" aria-label="Connections"><h3>Connections</h3>
          {#each ports as port, index (port.key)}<div class="property-row"><label for={id + '-port-' + index} title={port.key}>{port.label}</label><div class="property-control"><input id={id + '-port-' + index} readonly value={port.text} /></div></div>{/each}
        </section>
      {/if}
      {#if params}<section data-section="parameters" aria-label="Parameters"><h3>Parameters</h3><FieldValues fields={params} label="Parameters" /></section>{/if}
      {#if start.length}<section data-section="state" aria-label="State"><h3>State</h3><FieldValues fields={start} label="State" /></section>{/if}
    </PropertySections>
  </div>
  {#snippet footer()}<button type="button" onclick={onclose}>Close</button>{/snippet}
</Dialog>
<style>
  dl { margin-block: 0; }
  dt { color: inherit; }
  .completion { color: var(--color-text-3); font: var(--type-compact); margin-bottom: var(--spacing-md); }
</style>
