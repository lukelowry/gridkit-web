<script lang="ts">
  import { untrack } from 'svelte';
  import { portsOf, type CaseIssue, type JsonObject, targetKey, type ElementRef } from 'solver';
  import { fieldsOf } from './fields.js';
  import { labelOf, type IconName } from 'workspace';
  import { getSession, getWorkspace } from '../context.js';
  import Dialog from '../ui/Dialog.svelte';
  import FieldValues from './FieldValues.svelte';
  import Icon from '../ui/Icon.svelte';
  import PropertySections from '../ui/PropertySections.svelte';

  let { ref, onclose }: { ref: ElementRef; onclose: () => void } = $props();
  // The case as the dialog opened on it; the state runs start from, once read, gives this element its starting values.
  const session = getSession(), { notices } = getWorkspace(), document = session.document;
  const inspected = $derived(session.inspected);
  const row = untrack(() => document.get(ref)!);
  const { collection } = row.ref, value = row.value;
  const { class: kind, label: identifier } = labelOf(row);
  let starting = $state.raw<JsonObject>();
  $effect(() => {
    const opened = session.case, abort = new AbortController();
    starting = undefined;
    if (opened && inspected) opened.ask('elementState', { state: inspected.id, id: row.ref.id }, abort.signal)
      .then(values => { if (!abort.signal.aborted) starting = values; })
      .catch(error => { if (!abort.signal.aborted && error.name !== 'AbortError') notices.notify(error.message); });
    return () => abort.abort();
  });
  const definitions = untrack(() => document.ports({ collection, class: kind }));
  const metadata = untrack(() => document.fields({ collection, class: kind }));
  const membership = $derived(collection === 'buses' ? session.partitionOf(row.ref.id) : '');
  const name = collection !== 'devices' || typeof value.name === 'string' ? String(value.name ?? '') : undefined;
  const params = collection !== 'signals' ? fieldsOf(value.params, metadata, 'params.') : undefined;
  const start = $derived(inspected && collection !== 'signals'
    ? fieldsOf(starting, inspected.fields.get(targetKey({ collection, class: kind })) ?? [], 'state.') : []);
  const connections = portsOf(row);
  const ports = [...new Set([...Object.keys(definitions), ...Object.keys(connections)])].map(key => {
    const connection = connections[key];
    return { key, label: definitions[key]?.label ?? key,
      text: connection == null ? 'Not connected' : String(document.number(connection)) };
  });
  let completion = $state.raw<readonly CaseIssue[]>([]);
  $effect(() => {
    const opened = session.case, abort = new AbortController();
    completion = [];
    opened?.ask('issues', { id: row.ref.id }, abort.signal)
      .then(issues => { if (!abort.signal.aborted) completion = issues; })
      .catch(error => { if (!abort.signal.aborted && error.name !== 'AbortError') notices.notify(error.message); });
    return () => abort.abort();
  });
  const sections: readonly { id: string; label: string; icon: IconName }[] = $derived([
    { id: 'details', label: 'Details', icon: 'info' },
    ...(ports.length ? [{ id: 'connections', label: 'Connections', icon: 'network' as const }] : []),
    ...(params ? [{ id: 'parameters', label: 'Parameters', icon: 'model' as const }] : []),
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
        {#if membership}
          <dl class="property-row"><dt class="property-label">Partition</dt><dd>{membership}</dd></dl>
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
