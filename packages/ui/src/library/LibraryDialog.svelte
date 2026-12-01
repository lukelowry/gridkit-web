<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import { watchNotice } from '../ui/toasts.svelte.js';
  import { errorMessage } from '../ui/errors.js';
  import { preload } from '../ui/latkit.js';
  import type { Connection } from '../services/connection.svelte.js';
  import Dialog from '../ui/Dialog.svelte';
  import Icon from '../ui/Icon.svelte';
  import SearchField from '../ui/SearchField.svelte';
  import { filterChoices } from '../ui/filter.js';
  import type { Library, LibraryEntry } from '@gridkit/library';

  let { library, onopen, onclose }: {
    library: Connection<Library>;
    /** The workspace dismisses the library after a successful switch. */
    onopen: (file: File) => Promise<void>;
    onclose: () => void;
  } = $props();
  const favoriteDescription = $props.id();
  const request = new AbortController();
  onDestroy(() => request.abort());
  let folder = $state('');
  let query = $state('');
  let favorites = $state.raw<readonly string[]>([]);
  let favoritesError = $state('');
  let search = $state<SearchField>();
  let listed = $state.raw<readonly LibraryEntry[] | null>(null);
  let listError = $state('');
  let listAttempt = $state(0), listPending = $state(false);
  let opening = $state('');
  let failed = $state('');
  watchNotice(() => failed || favoritesError);
  watchNotice(() => library.status === 'unreachable' ? library.error : listError, () => ({ action: { label: 'Try again', run: () => { if (library.status === 'unreachable') void library.connect(); else if (!listPending) listAttempt++; } } }));
  const crumbs = $derived(folder.split('/').filter(Boolean));
  const favoritePaths = $derived(new Set(favorites));
  const matches = $derived(filterChoices(listed ?? [], query, entry => entry.title));

  const pageSize = 50;
  let requestedPage = $state(0);
  let list: HTMLDivElement;
  const pageCount = $derived(Math.ceil(matches.length / pageSize));
  const page = $derived(Math.min(requestedPage, Math.max(0, pageCount - 1)));
  const pageEntries = $derived(matches.slice(page * pageSize, (page + 1) * pageSize));

  function filter(next: string) {
    query = next;
    requestedPage = 0;
    if (list) list.scrollTop = 0;
  }

  async function changePage(next: number) {
    requestedPage = next;
    await tick();
    list.scrollTop = 0;
    list.querySelector<HTMLButtonElement>('.library__entry')?.focus({ preventScroll: true });
  }

  // Favorite markers load independently; metadata never holds up browsing.
  $effect(() => {
    const current = library.value;
    favorites = []; favoritesError = '';
    if (!current) return;
    const loading = new AbortController();
    current.favorites(loading.signal).then(paths => {
      if (loading.signal.aborted) return;
      favorites = paths;
    }, cause => {
      if (loading.signal.aborted) return;
      favoritesError = errorMessage(cause, 'Favorites could not be loaded.');
    });
    return () => loading.abort();
  });

  // Each folder is listed afresh as it is shown; one unchanged since is answered from the browser's cache.
  $effect(() => {
    const current = library.value, at = folder, attempt = listAttempt;
    if (!current) return;
    const loading = new AbortController();
    if (!attempt) { listed = null; listError = ''; }
    listPending = true;
    current.list(at, loading.signal).then(entries => {
      if (loading.signal.aborted) return;
      listed = entries; listError = ''; listPending = false;
      if (attempt) search?.focus();
    }, cause => {
      if (loading.signal.aborted) return;
      listPending = false; listError = errorMessage(cause, 'Could not list the library.');
    });
    return () => loading.abort();
  });

  function show(next: string) { folder = next; listAttempt = 0; filter(''); failed = ''; search?.focus(); }
  async function choose(entry: Pick<LibraryEntry, 'path' | 'folder'>) {
    if (opening) return;
    if (entry.folder) { show(entry.path); return; }
    const trigger = document.activeElement;
    opening = entry.path; failed = '';
    // The network shows next: its GPU loads while the case downloads.
    preload();
    try {
      const file = await library.value!.open(entry, request.signal);
      if (request.signal.aborted) return;
      await onopen(file);
    } catch (cause) {
      if (!request.signal.aborted) failed = errorMessage(cause, 'Could not open the case.');
    } finally {
      opening = '';
      await tick();
      if (trigger instanceof HTMLElement && trigger.isConnected &&
        (document.activeElement === document.body || document.activeElement instanceof HTMLDialogElement)) {
        trigger.focus({ preventScroll: true });
      }
    }
  }
</script>

{#snippet pages()}
  <nav class="library__pages" aria-label="Case pages">
    <span role="status">Page {page + 1} of {pageCount}</span>
    <div class="c-toolbar__group">
      <button type="button" class="c-icon-btn" aria-label="Previous page" title="Previous page"
        disabled={!!opening || page === 0} onclick={() => changePage(page - 1)}><Icon name="previous" /></button>
      <button type="button" class="c-icon-btn" aria-label="Next page" title="Next page"
        disabled={!!opening || page + 1 === pageCount} onclick={() => changePage(page + 1)}><Icon name="next" /></button>
    </div>
  </nav>
{/snippet}

<Dialog label="Library" closeLabel="Close library" compact busy={!!opening} footer={pageCount > 1 ? pages : undefined} {onclose}>
  <div class="library">
    <span id={favoriteDescription} hidden>Favorite</span>
      <SearchField label="Find a case" bind:this={search} bind:value={() => query, filter} disabled={!!opening}
        onkeydown={event => { if (event.key === 'Enter' && pageEntries[0]) { event.preventDefault(); void choose(pageEntries[0]); } }} />
      {#if folder}
        <nav class="library__trail" aria-label="Folder">
          <button type="button" disabled={!!opening} onclick={() => show('')}>Library</button>
          {#each crumbs as crumb, index (index)}
            <span aria-hidden="true">/</span>
            <button type="button" disabled={!!opening} aria-current={index === crumbs.length - 1 ? 'location' : undefined}
              onclick={() => show(`${crumbs.slice(0, index + 1).join('/')}/`)}>{crumb}</button>
          {/each}
        </nav>
      {/if}
      <div class="library__content c-scroll-region" bind:this={list}>
        {#if !listed}
          <p class="library__state" role="status">{listPending ? 'Loading…' : ''}</p>
        {:else}
          <ul aria-label="Cases">
            {#each pageEntries as entry (entry.path)}
              {@const favorite = !entry.folder && favoritePaths.has(entry.path)}
              <li>
                <button type="button" class={['c-action library__entry', { favorite }]} aria-describedby={favorite ? favoriteDescription : undefined}
                  aria-busy={opening === entry.path} disabled={!!opening} title={entry.path} onclick={() => void choose(entry)}>
                  <Icon name={entry.folder ? 'folder' : favorite ? 'star' : 'file'} />
                  <span class="library__title">{entry.title}</span>
                  <span class="library__opening" class:idle={opening !== entry.path} role="status">{opening === entry.path ? 'Opening…' : ''}</span>
                </button>
              </li>
            {:else}
              <li class="library__state">{query.trim() ? 'No matching cases.' : 'No cases here.'}</li>
            {/each}
          </ul>
        {/if}
      </div>
  </div>
</Dialog>

<style>
  .library { display: flex; flex-direction: column; block-size: 28rem; min-block-size: 0; gap: var(--spacing-sm); padding: var(--spacing-md); }
  .library__content { flex: 1; }
  .library__pages { display: flex; align-items: center; justify-content: space-between; gap: var(--spacing-sm); inline-size: 100%;
    font: var(--type-caption); font-variant-numeric: tabular-nums; color: var(--color-text-2); }
  .library__trail { display: flex; flex-wrap: wrap; align-items: center; gap: var(--spacing-2xs); min-inline-size: 0; max-block-size: min(25dvh, 8rem);
    overflow-y: auto; color: var(--color-text-3); font: var(--type-caption); }
  .library__trail button { min-inline-size: 0; max-inline-size: 100%; min-height: var(--control-height); padding: 0 6px;
    white-space: normal; overflow-wrap: anywhere; text-align: start; color: var(--color-text-2); font: inherit; }
  .library__trail button[aria-current] { color: var(--color-text-1); }
  ul { margin: 0; padding: 0; list-style: none; }
  .library__entry { padding-inline: var(--spacing-sm); }
  .library__entry :global(svg) { color: var(--color-text-3); }
  .library__entry.favorite :global(svg) { color: var(--color-text-1); fill: currentColor; }
  .library__title { min-width: 0; overflow: hidden; color: var(--color-text-1); text-overflow: ellipsis; white-space: nowrap; }
  .library__opening { flex: none; inline-size: 8ch; white-space: nowrap; margin-left: auto; color: var(--color-text-3); font: var(--type-caption); }
  .library__state { margin: var(--spacing-sm); color: var(--color-text-2); font: var(--type-compact); overflow-wrap: anywhere; }
  .library__opening.idle { visibility: hidden; }
</style>
