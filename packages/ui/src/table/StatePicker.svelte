<script lang="ts">
  import { stateIssues, type CaseDocument, type State } from '@gridkit/library';
  import type { StateFile } from '@gridkit/library/gridkit';
  import { stateName } from '../library/choices.js';
  import ChoiceRow from '../ui/ChoiceRow.svelte';
  import Icon from '../ui/Icon.svelte';
  import PickerPanel from '../ui/PickerPanel.svelte';
  import Popover from '../ui/Popover.svelte';
  import { filterChoices } from '../ui/filter.js';

  let { document, caseFile, states, from, values, error, onstate, onstatefiles }: {
    document: CaseDocument; caseFile: string;
    /** The states the case's runs may start from, the one they do, what it holds once read, and why it could not be. */
    states: readonly StateFile[]; from: StateFile | null; values: State | null; error: string;
    onstate: (state: StateFile | null) => void; onstatefiles: (files: readonly File[]) => void;
  } = $props();
  let popover: Popover, picker: HTMLInputElement, query = $state('');
  const name = (state: StateFile | null) => stateName(state, caseFile);
  /** Where the state read would not start the case as it says. Why it could not be read is told where errors are. */
  const issues = $derived(from && values ? stateIssues(document, values).map(issue => issue.message) : []);
  const shown = $derived(filterChoices(states, query, name));
  export function open() { popover.open(); }
</script>

<input type="file" hidden multiple accept=".json" aria-label="Choose state files" bind:this={picker}
  onchange={event => { const files = [...event.currentTarget.files ?? []]; event.currentTarget.value = ''; if (files.length) onstatefiles(files); }} />
<Popover bind:this={popover} label="Starts from" onopen={() => { query = ''; }}>
  {#snippet trigger(id)}
    <button class={['c-select state-trigger', { warning: issues.length > 0, error: !!error }]} popovertarget={id}
      aria-label={`Starts from, ${name(from)}`} aria-describedby={`${id}-status`} title={[name(from), ...issues].join('\n')}>
      <Icon name={error || issues.length ? 'warning' : 'state'} /><span>{name(from)}</span>
    </button>
    <span class="sr-only" id={`${id}-status`} role="status">{issues.join(' ')}</span>
  {/snippet}
  {#snippet children(close)}
    <PickerPanel label="Find states" search={states.length > 6} bind:query empty={!shown.length && !!query.trim()} emptyText="No matching states.">
      {#each shown as state (state.reference)}
        <ChoiceRow label={name(state)} title={state.stem} selected={state === from} onselect={() => { onstate(state); close(); }} />
      {/each}
      {#if !query.trim()}<ChoiceRow label={name(null)} selected={!from} onselect={() => { onstate(null); close(); }} />{/if}
      {#snippet footer()}<button type="button" onclick={() => { close(); picker.click(); }}>Open state files…</button>{/snippet}
    </PickerPanel>
  {/snippet}
</Popover>

<style>
  /* Named beside the header's other pickers, marked as the State view is, or as a warning where the state does not fit. */
  .state-trigger { max-width: 14rem; justify-content: flex-start; gap: 6px; }
  .state-trigger.warning > :global(svg) { color: var(--color-warning); }
  .state-trigger.error > :global(svg) { color: var(--color-error); }
  /* A phone's header keeps its mark alone, as it keeps Search's. */
  @media (max-width: 767px) {
    .state-trigger { width: var(--control-height); padding: 0; justify-content: center; }
    .state-trigger > span, .state-trigger::after { display: none; }
  }
</style>
