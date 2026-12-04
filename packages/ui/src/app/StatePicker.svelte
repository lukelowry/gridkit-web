<script lang="ts">
  import { stateIssues, type CaseDocument, type State } from '@gridkit/library';
  import type { StateFile } from '@gridkit/library/gridkit';
  import { stateName } from '../library/choices.js';
  import ChoiceRow from '../ui/ChoiceRow.svelte';
  import Icon from '../ui/Icon.svelte';
  import HeaderSelect from '../ui/HeaderSelect.svelte';
  import PickerPanel from '../ui/PickerPanel.svelte';
  import Popover from '../ui/Popover.svelte';
  import { filterChoices } from '../ui/filter.js';
  import { save } from '../ui/files.js';
  import { notify } from '../ui/toasts.svelte.js';
  import { errorMessage } from '../ui/errors.js';

  let { document, caseFile, states, from, values, error, disabled, onstate, onstatefiles }: {
    document: CaseDocument; caseFile: string;
    /** The states the case's runs may start from, the one they do, what it holds once read, and why it could not be. */
    states: readonly StateFile[]; from: StateFile | null; values: State | null; error: string; disabled: boolean;
    onstate: (state: StateFile | null) => void; onstatefiles: (files: readonly File[]) => void;
  } = $props();
  let picker: HTMLInputElement, query = $state('');
  const name = (state: StateFile | null) => stateName(state, caseFile);
  /** Where the state read would not start the case as it says. Why it could not be read is told where errors are. */
  const issues = $derived(from && values ? stateIssues(document, values).map(issue => issue.message) : []);
  const shown = $derived(filterChoices(states, query, name));
  async function downloadState(state: StateFile) {
    try { await save(`${state.stem}.state.json`, async output => { await (await state.open()).stream().pipeTo(output); }); }
    catch (cause) { notify(errorMessage(cause, 'Could not download the state.')); }
  }
</script>

<input type="file" hidden multiple accept=".json" aria-label="Choose state files" bind:this={picker}
  onchange={event => { const files = [...event.currentTarget.files ?? []]; event.currentTarget.value = ''; if (files.length) onstatefiles(files); }} />
<Popover label="Starts from" onopen={() => { query = ''; }}>
  {#snippet trigger(id)}
    <HeaderSelect text={name(from)} {disabled} popovertarget={id} aria-haspopup="dialog"
      aria-label={`Starts from, ${name(from)}`} aria-describedby={`${id}-status`} title={[`Starts from ${name(from)}`, error, ...issues].filter(Boolean).join('\n')}>
      <span class={['state-icon', { warning: issues.length > 0, error: !!error }]}><Icon name={error || issues.length ? 'warning' : 'state'} /></span>
    </HeaderSelect>
    <span class="sr-only" id={`${id}-status`} role="status">{error || issues.join(' ')}</span>
  {/snippet}
  {#snippet children(close)}
    <PickerPanel label="Find states" search={states.length > 6} bind:query empty={!shown.length && !!query.trim()} emptyText="No matching states.">
      {#each shown as state (state.reference)}
        <ChoiceRow label={name(state)} title={state.stem} selected={state === from} onselect={() => { onstate(state); close(); }} />
      {/each}
      {#if !query.trim()}<ChoiceRow label={name(null)} selected={!from} onselect={() => { onstate(null); close(); }} />{/if}
      {#snippet footer()}
        {#if from}<button type="button" class="c-action" onclick={() => { close(); if (from) void downloadState(from); }}><Icon name="download" />Download state</button>{/if}
        <button type="button" class="c-action" onclick={() => { close(); picker.click(); }}><Icon name="folder" />Open state files…</button>
      {/snippet}
    </PickerPanel>
  {/snippet}
</Popover>

<style>
  .state-icon { display: inline-flex; flex: none; }
  .warning { color: var(--color-warning); }
  .error { color: var(--color-error); }
</style>
