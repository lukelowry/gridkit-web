<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import type { LibraryCase, LibraryFile } from 'library';
  import { grouped, matches, sizeOf, inputName, wordsOf, type Command } from 'workspace';
  import { getWorkspace } from '../context.js';
  import Dialog from '../ui/Dialog.svelte';
  import Icon from '../ui/Icon.svelte';
  import Menu from '../ui/Menu.svelte';
  import SearchField from '../ui/SearchField.svelte';
  import LibraryList from './LibraryList.svelte';

  let { openFiles }: { openFiles: Command } = $props();
  const workspace = getWorkspace(), { library, notices } = workspace, label = 'Library';
  const id = $props.id();
  // A case being read keeps it open.
  const onclose = () => { if (!workspace.session?.busy) workspace.dialogs.close('library'); };
  // Closed while a case downloads, the library opens nothing later.
  const request = new AbortController();
  onDestroy(() => request.abort());
  const cases = $derived(workspace.cases);
  let query = $state(''), selected = $state('');
  const all = $derived({ label: 'All cases', cases: cases?.cases ?? [] });
  const favorites = $derived(cases?.favorites.length ? { label: 'Favorites', cases: cases.favorites } : undefined);
  const collections = $derived(cases?.collections ?? []);
  const choices = $derived([favorites ? [all, favorites] : [all], collections]);
  const current = $derived(collections.length ? choices.flat().find(group => group.label === selected) ?? all : all);
  const menu = $derived(choices.map(group => group.map(({ label }) => ({
    label, checked: current.label === label, run: () => { selected = label; },
  }))));
  const words = $derived(wordsOf(query));
  const shown = $derived(words.length ? current.cases.filter(entry => matches(entry, words)) : current.cases);
  const groups = $derived.by(() => {
    if (current !== all) return [{ label: current.label, heading: false, cases: shown }];
    const first = !words.length && favorites;
    const pinned = first && new Set(first.cases.map(entry => entry.path));
    return [
      ...(first ? [{ ...first, heading: true }] : []),
      ...grouped(pinned ? shown.filter(entry => !pinned.has(entry.path)) : shown).map(group => ({
        label: group.folder.replace(/\/$/, '') || (first ? 'Other cases' : label),
        heading: !!(group.folder || first), cases: group.cases,
      })),
    ];
  });
  let entry = $state.raw<LibraryCase | null>(null);
  let detail = $state(false);
  let search: SearchField;
  let list = $state<LibraryList>();
  let optionsPage: HTMLDivElement;
  /** The row opening, and how much of its case has arrived. */
  let opening = $state(''), received = $state(0), total = $state(0);

  notices.watch(() => library.status === 'unreachable' ? library.error : cases?.error ?? '', () => ({ action: { label: 'Try again', run: retry } }));
  notices.watch(() => cases?.configError ?? '');
  // Read again each time it is shown; what was read before shows meanwhile. Only the library showing reads it again.
  $effect(() => {
    const current = cases;
    if (!current) return;
    untrack(() => current.refresh());
    return () => current.stop();
  });
  function retry() { if (library.status === 'unreachable') void library.connect(); else cases?.refresh(); }

  function browseCase(next: LibraryCase) {
    if (!next.states.length) { void openEntry(next); return; }
    entry = next;
    optionsPage.scrollTop = 0;
    detail = true;
  }
  async function back() {
    detail = false;
    await tick();
    if (!entry || !await list?.focusCase(entry.path)) search.focus();
  }
  async function openEntry(entry: LibraryCase, state?: LibraryFile) {
    if (opening || !library.value) return;
    const trigger = document.activeElement;
    opening = entry.path; received = 0; total = entry.size;
    try {
      await workspace.openCase(library.value, entry, {
        ...state && { state }, signal: request.signal, progress: bytes => { received = bytes; },
      });
    } finally {
      opening = '';
      await tick();
      if (trigger instanceof HTMLElement && trigger.isConnected &&
        (document.activeElement === document.body || document.activeElement instanceof HTMLDialogElement)) trigger.focus({ preventScroll: true });
    }
  }
</script>

{#snippet progress()}
  <span class="library__progress" role="status">Opening… {sizeOf(received)} of {sizeOf(total)}</span>
{/snippet}

{#snippet stateRow(item: LibraryCase, state: LibraryFile)}
  <button type="button" class="c-action library__entry" disabled={!!opening}
    onclick={() => void openEntry(item, state)}>
    <Icon name="reference" /><span>{inputName(state, item.stem, 'State')}</span>
  </button>
{/snippet}

<Dialog label={detail && entry ? entry.stem : label} closeLabel="Close library" compact busy={!!opening}
  back={detail ? { label: 'Back to library', run: back } : undefined} {onclose}>
  <div class="library">
    <div class="library__pages" class:detail>
      <div class="library__page" inert={detail} aria-hidden={detail}>
        <div class="library__filters">
          {#if collections.length}
            <Menu label="Collection" groups={menu}>
              {#snippet trigger(popup, expanded)}
                <button type="button" class="c-select" aria-label={'Collection, ' + current.label} title={current.label}
                  aria-haspopup="menu" aria-expanded={expanded} aria-controls={popup} popovertarget={popup} disabled={!!opening}>
                  <span>{current.label}</span>
                </button>
              {/snippet}
            </Menu>
          {/if}
          <SearchField bind:this={search} label="Find a case, state or partition" placeholder="Find cases" bind:value={query} disabled={!!opening}
            onkeydown={event => {
              const first = groups[0]?.cases[0];
              if (event.key === 'Enter' && first) { event.preventDefault(); void openEntry(first); }
            }} />
        </div>
        <span class="sr-only" role="status">{#if cases && !cases.reading}{shown.length} {shown.length === 1 ? 'case' : 'cases'}{/if}</span>
        {#if !cases || !cases.cases.length && cases.reading}
          <p class="library__state" role="status">{library.status === 'unreachable' ? '' : 'Loading…'}</p>
        {:else if !shown.length}
          <p class="library__state">{words.length ? 'No matching cases.' : 'No cases here.'}</p>
        {:else}
          {#key [current.label, query]}<LibraryList bind:this={list} {groups} {opening} onchoose={browseCase} />{/key}
          {#if opening && !detail}{@render progress()}{/if}
        {/if}
      </div>
      <div class="library__page" inert={!detail} aria-hidden={!detail}>
        <div class="library__content c-scroll-region" bind:this={optionsPage}>
          {#if entry}
            <section aria-labelledby={id + '-states'}>
              <h3 class="c-choice-label" id={id + '-states'}>State</h3>
              {#each entry.states as file (file.path)}{@render stateRow(entry, file)}{/each}
            </section>
            {#if opening}{@render progress()}{/if}
          {/if}
        </div>
      </div>
    </div>
  </div>
  {#snippet leading()}
    <button type="button" class="library__open" disabled={openFiles.disabled} onclick={openFiles.run}>
      {#if openFiles.icon}<Icon name={openFiles.icon} />{/if}{openFiles.label}
    </button>
  {/snippet}
</Dialog>

<style>
  .library { block-size: 32rem; min-block-size: 0; overflow: clip; }
  .library__open { display: inline-flex; align-items: center; gap: var(--spacing-sm); }
  .library__pages { display: flex; block-size: 100%; transition: transform 180ms cubic-bezier(.2,.7,.2,1); }
  .library__pages.detail { transform: translateX(-100%); }
  .library__page { flex: 0 0 100%; min-width: 0; box-sizing: border-box; display: flex; flex-direction: column; gap: var(--spacing-sm); padding: var(--spacing-md); }
  .library__content { flex: 1; min-block-size: 0; }
  .library__filters { display: flex; flex-wrap: wrap; gap: var(--spacing-sm); }
  .library__filters > :global(.popover-anchor) { flex: 2 1 8rem; }
  .library__filters > :global(.search-field) { flex: 3 1 11rem; }
  .library__progress { margin-inline-start: var(--spacing-lg); color: var(--color-text-3); font: var(--type-caption); font-variant-numeric: tabular-nums; }
  .library__state { margin: var(--spacing-sm); color: var(--color-text-2); font: var(--type-compact); overflow-wrap: anywhere; }
  :global(:root[data-motion="reduce"]) .library__pages { transition: none; }
  @media (prefers-reduced-motion: reduce) { .library__pages { transition: none; } }
</style>
