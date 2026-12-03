<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import type { Library, LibraryCase, LibraryFile, Reading } from '@gridkit/library';
  import { watchNotice } from '../ui/toasts.svelte.js';
  import type { Connection } from '../services/connection.svelte.js';
  import Dialog from '../ui/Dialog.svelte';
  import Icon from '../ui/Icon.svelte';
  import SearchField from '../ui/SearchField.svelte';
  import { casesOf } from './cases.svelte.js';
  import { favoritesIn, grouped, matches, preferred, qualifier, sizeOf, wordsOf } from './choices.js';

  let { library, label, oncase, onclose }: {
    library: Connection<Library>;
    label: string;
    oncase: (library: Library, entry: LibraryCase, state: LibraryFile | null, reading: Reading) => Promise<boolean>;
    onclose: () => void;
  } = $props();
  const id = $props.id();
  // Closed while a case downloads, the library opens nothing later.
  const request = new AbortController();
  onDestroy(() => request.abort());
  const cases = $derived(library.value && casesOf(library.value));
  let query = $state('');
  const words = $derived(wordsOf(query));
  const shown = $derived(cases ? cases.cases.filter(entry => matches(entry, words)) : []);
  const favorites = $derived(cases && !words.length ? favoritesIn(cases.cases, cases.favorites) : []);
  const pinned = $derived(new Set(favorites.map(entry => entry.path)));
  const groups = $derived(grouped(shown.filter(entry => !pinned.has(entry.path))));
  let entry = $state.raw<LibraryCase | null>(null);
  let detail = $state(false);
  let search: SearchField;
  let optionsPage: HTMLDivElement;
  /** The row opening, and how much of its case has arrived. */
  let opening = $state(''), received = $state(0), total = $state(0);

  watchNotice(() => library.status === 'unreachable' ? library.error : cases?.error ?? '', () => ({ action: { label: 'Try again', run: retry } }));
  watchNotice(() => cases?.favoritesError ?? '');
  // Read again each time it is shown; what was read before shows meanwhile. Only the library showing reads it again.
  $effect(() => {
    const current = cases;
    if (!current) return;
    untrack(() => current.refresh());
    return () => current.stop();
  });
  function retry() { if (library.status === 'unreachable') void library.connect(); else cases?.refresh(); }

  const rowId = (path: string) => `${id}-${encodeURIComponent(path)}`;

  function browseCase(next: LibraryCase) {
    if (!next.states.length) { void openEntry(next); return; }
    entry = next;
    optionsPage.scrollTop = 0;
    detail = true;
  }
  async function back() {
    detail = false;
    await tick();
    const row = entry && document.getElementById(rowId(entry.path));
    if (row) row.focus({ preventScroll: true });
    else search.focus();
  }
  async function openEntry(entry: LibraryCase, state = preferred(entry, words)) {
    if (opening || !library.value) return;
    const trigger = document.activeElement;
    opening = entry.path; received = 0; total = entry.size;
    try { await oncase(library.value, entry, state, { signal: request.signal, progress: bytes => { received = bytes; } }); }
    finally {
      opening = '';
      await tick();
      if (trigger instanceof HTMLElement && trigger.isConnected &&
        (document.activeElement === document.body || document.activeElement instanceof HTMLDialogElement)) trigger.focus({ preventScroll: true });
    }
  }
</script>

{#snippet caseRow(item: LibraryCase)}
  <li>
    <button type="button" class="c-action library__entry" id={rowId(item.path)} title={item.path}
      aria-busy={opening === item.path} disabled={!!opening} onclick={() => browseCase(item)}>
      <Icon name="network" /><span class="library__title">{item.stem}</span>
      {#if item.states.length}<span class="library__next"><Icon name="next" /></span>{/if}
    </button>
    {#if opening === item.path && !detail}{@render progress()}{/if}
  </li>
{/snippet}

{#snippet progress()}
  <span class="library__progress" role="status">Opening… {sizeOf(received)} of {sizeOf(total)}</span>
{/snippet}

{#snippet stateRow(item: LibraryCase, state: LibraryFile | null, name: string)}
  <button type="button" class="c-action library__entry" disabled={!!opening}
    onclick={() => void openEntry(item, state)}>
    <Icon name="reference" /><span>{name}</span>
  </button>
{/snippet}

<Dialog label={detail && entry ? entry.stem : label} closeLabel="Close library" compact busy={!!opening}
  back={detail ? { label: 'Back to library', run: back } : undefined} {onclose}>
  <div class="library">
    <div class="library__pages" class:detail>
      <div class="library__page" inert={detail} aria-hidden={detail}>
        <SearchField bind:this={search} label="Find a case or state" placeholder="Find cases" bind:value={query} disabled={!!opening}
          onkeydown={event => {
            const first = favorites[0] ?? shown[0];
            if (event.key === 'Enter' && first) { event.preventDefault(); void openEntry(first); }
          }} />
        <span class="sr-only" role="status">{#if cases && !cases.reading}{shown.length} {shown.length === 1 ? 'case' : 'cases'}{/if}</span>
        <div class="library__content c-scroll-region">
          {#if !cases || !cases.cases.length && cases.reading}
            <p class="library__state" role="status">{library.status === 'unreachable' ? '' : 'Loading…'}</p>
          {:else if !shown.length}
            <p class="library__state">{words.length ? 'No matching cases.' : 'No cases here.'}</p>
          {:else}
            <ul class="library__groups" aria-label="Cases">
              {#if favorites.length}
                <li class="library__group">
                  <h3 class="library__folder">Favorites</h3>
                  <ul aria-label="Favorites">
                    {#each favorites as favorite (favorite.path)}{@render caseRow(favorite)}{/each}
                  </ul>
                </li>
              {/if}
              {#each groups as group (group.folder)}
                {@const folder = group.folder.replace(/\/$/, '') || (favorites.length ? 'Other cases' : label)}
                <li class="library__group">
                  {#if group.folder || favorites.length}<h3 class="library__folder">{folder}</h3>{/if}
                  <ul aria-label={folder}>
                    {#each group.cases as entry (entry.path)}{@render caseRow(entry)}{/each}
                  </ul>
                </li>
              {/each}
            </ul>
          {/if}
        </div>
      </div>
      <div class="library__page" inert={!detail} aria-hidden={!detail}>
        <div class="library__content c-scroll-region" bind:this={optionsPage}>
          {#if entry}
            <section aria-labelledby={id + '-states'}>
              <h3 class="c-choice-label" id={id + '-states'}>Open with state</h3>
              {#each entry.states as file (file.path)}{@render stateRow(entry, file, qualifier(file.stem, entry.stem, 'Saved state'))}{/each}
              {@render stateRow(entry, null, 'Flat start')}
            </section>
            {#if opening}{@render progress()}{/if}
          {/if}
        </div>
      </div>
    </div>
  </div>
</Dialog>

<style>
  .library { block-size: 32rem; min-block-size: 0; overflow: clip; }
  .library__pages { display: flex; block-size: 100%; transition: transform 180ms cubic-bezier(.2,.7,.2,1); }
  .library__pages.detail { transform: translateX(-100%); }
  .library__page { flex: 0 0 100%; min-width: 0; box-sizing: border-box; display: flex; flex-direction: column; gap: var(--spacing-sm); padding: var(--spacing-md); }
  .library__content { flex: 1; min-block-size: 0; }
  ul { margin: 0; padding: 0; list-style: none; }
  .library__group + .library__group { margin-block-start: var(--spacing-sm); }
  .library__folder { margin: 0; padding: var(--spacing-xs) var(--spacing-sm); color: var(--color-text-3); font: var(--type-caption); overflow-wrap: anywhere; }
  .library__title { min-width: 0; overflow: hidden; color: var(--color-text-1); text-overflow: ellipsis; white-space: nowrap; }
  .library__next { display: flex; margin-inline-start: auto; }
  .library__progress { margin-inline-start: var(--spacing-lg); color: var(--color-text-3); font: var(--type-caption); font-variant-numeric: tabular-nums; }
  .library__state { margin: var(--spacing-sm); color: var(--color-text-2); font: var(--type-compact); overflow-wrap: anywhere; }
  :global(:root[data-motion="reduce"]) .library__pages { transition: none; }
  @media (prefers-reduced-motion: reduce) { .library__pages { transition: none; } }
</style>
