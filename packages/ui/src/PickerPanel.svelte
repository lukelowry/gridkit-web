<script lang="ts">
  import type { Snippet } from 'svelte';
  import SearchField from './SearchField.svelte';
  import { focusWithin, rove } from './focus.js';
  let { label, query = $bindable(''), search = true, header, footer, leading, children, empty = false, emptyText = 'No matches.', height, maxHeight = 320, virtual = false, onfocusresults }: {
    label: string; query?: string; search?: boolean; header?: Snippet; footer?: Snippet | undefined; leading?: Snippet; children: Snippet;
    empty?: boolean; emptyText?: string; height?: number; maxHeight?: number; virtual?: boolean; onfocusresults?: () => void;
  } = $props();
  let results: HTMLDivElement;
  let field = $state<HTMLInputElement>();
  function focusResults() {
    if (onfocusresults) onfocusresults(); else focusWithin(results, 'first');
  }
  function navigate(event: KeyboardEvent) {
    // Typing among the results searches them: the key lands in the search field it moves to.
    if (field && event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey
      && !(event.target instanceof HTMLInputElement)) { field.focus({ preventScroll: true }); return; }
    if (!(event.target instanceof Element) || event.target.closest('[popover]') !== results.closest('[popover]') ||
        !event.target.closest('[data-picker-choice]')) return;
    const choices = [...results.querySelectorAll<HTMLButtonElement>('[data-picker-choice]')].filter(node => node.checkVisibility());
    const next = rove(event.key, choices.indexOf(document.activeElement as HTMLButtonElement), choices.length);
    if (next !== undefined) { event.preventDefault(); choices[next]!.focus(); }
  }
</script>
<div class="picker-panel">
  {#if header}<header>{@render header()}</header>{/if}
  {#if search}<div class="picker-search"><SearchField {label} bind:value={query} bind:input={field} onkeydown={event => {
    if (event.key === 'ArrowDown' || event.key === 'Enter') { event.preventDefault(); focusResults(); }
  }} /></div>{/if}
  {@render leading?.()}
  <!-- Only choice-row navigation is intercepted; grids and native inputs retain their own keys. -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class={['picker-results', { 'c-options': !virtual, virtual }]} tabindex="-1" bind:this={results} onkeydown={navigate} style:max-height={maxHeight + 'px'} style:height={height === undefined ? undefined : height + 'px'}>
    {#if empty}<p class="picker-empty">{emptyText}</p>{:else}{@render children()}{/if}
  </div>
  {#if footer}<div class="c-options">{@render footer()}</div>{/if}
</div>
<style>
  .picker-panel { display: flex; flex-direction: column; flex: 0 1 auto; min-height: 0; min-width: 0; }
  .picker-search { flex: none; padding: var(--spacing-sm); border-bottom: 1px solid var(--color-border); }
  .picker-results { position: relative; min-height: 0; min-width: 0; overflow: auto; overscroll-behavior: contain; }
  .picker-results.virtual { overflow: hidden; flex: 0 1 auto; }
  .picker-empty { margin: 0; padding: var(--spacing-sm); font: var(--type-compact); color: var(--color-text-2); }
  header { display: flex; flex: none; align-items: center; justify-content: space-between; gap: var(--spacing-sm); padding: var(--spacing-xs) var(--spacing-sm); }
</style>
