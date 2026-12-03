<script lang="ts">
  import { stateIssues, type CaseDocument, type State } from '@gridkit/library';
  import type { StateFile } from '@gridkit/library/gridkit';
  import Icon from '../ui/Icon.svelte';

  let { document, states, from, values, error, onstate, onstatefiles }: {
    document: CaseDocument;
    /** The states the case's runs may start from, the one they do, what it holds once read, and why it could not be. */
    states: readonly StateFile[]; from: StateFile | null; values: State | null; error: string;
    onstate: (state: StateFile | null) => void; onstatefiles: (files: readonly File[]) => void;
  } = $props();
  const id = $props.id();
  let picker: HTMLInputElement;
  /** What the state says of where this case starts, once read: nothing where it fits. */
  const notes = $derived(error ? [error] : !from ? ['Every bus starts at 1.0∠0.'] : !values ? ['Reading the state…']
    : stateIssues(document, values).map(issue => issue.message));
</script>

<div class="starts-from" role="group" aria-label="State file">
  <input type="file" hidden multiple accept=".json" aria-label="Choose state files" bind:this={picker}
    onchange={event => { const files = [...event.currentTarget.files ?? []]; event.currentTarget.value = ''; if (files.length) onstatefiles(files); }} />
  <label for={id}>Starts from</label>
  <select {id} aria-describedby={`${id}-notes`} value={from ? states.indexOf(from) : -1}
    onchange={event => { const index = Number(event.currentTarget.value); onstate(index < 0 ? null : states[index] ?? null); }}>
    {#each states as item, index (item.reference)}<option value={index}>{item.stem}</option>{/each}
    <option value={-1}>No state</option>
  </select>
  <button type="button" class="c-icon-btn" aria-label="Open state files…" title="Open state files…" onclick={() => picker.click()}><Icon name="open" /></button>
  <p id={`${id}-notes`} role="status">{notes.join(' ')}</p>
</div>

<style>
  .starts-from { display: flex; flex-wrap: wrap; align-items: center; gap: var(--spacing-xs) var(--spacing-sm);
    padding: var(--spacing-xs) var(--spacing-md); border-bottom: 1px solid var(--color-divider); }
  label { color: var(--color-text-2); font: var(--type-label); }
  select { min-width: 0; max-width: 16rem; }
  p { flex: 1 1 16rem; margin: 0; color: var(--color-text-3); font: var(--type-caption); overflow-wrap: anywhere; }
  p:empty { display: none; }
</style>
