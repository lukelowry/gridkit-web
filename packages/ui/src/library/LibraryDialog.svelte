<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import type { Library, LibraryCase, LibraryFile, Reading } from '@gridkit/library';
  import { watchNotice } from '../ui/toasts.svelte.js';
  import type { Connection } from '../services/connection.svelte.js';
  import Dialog from '../ui/Dialog.svelte';
  import Icon from '../ui/Icon.svelte';
  import SearchField from '../ui/SearchField.svelte';
  import { casesOf } from './cases.svelte.js';
  import { favoritesIn, grouped, matches, preferred, sizeOf, wordsOf } from './choices.js';

  interface Choice { readonly state: LibraryFile | null; readonly solver: LibraryFile | null }
  type Selection = { state: LibraryFile | null | 'study'; solver: LibraryFile | null };
  let { library, label, oncase, onsolver, onclose }: {
    library: Connection<Library>;
    /** What the library is called: the service's, or a folder's name. */
    label: string;
    /**
     * Opens `entry` from `choice.state` under the study `choice.solver` holds, read as `choice` says; answers whether it opened,
     * which closes the library.
     */
    oncase: (library: Library, entry: LibraryCase, choice: Choice & Reading) => Promise<boolean>;
    /** Opens what the solver file `solver` names. */
    onsolver: (library: Library, solver: LibraryFile, reading: Reading) => Promise<boolean>;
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
  const pinned = $derived(new Map(favorites.map(item => [item.entry.path, item.solver])));
  const groups = $derived(grouped(shown.filter(entry => !pinned.has(entry.path))));
  let entry = $state.raw<LibraryCase | null>(null);
  let study = $state.raw<LibraryFile | null>(null);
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
  const qualifier = (file: LibraryFile, entry: LibraryCase, fallback: string) => file.stem === entry.stem ? fallback : file.stem.slice(entry.stem.length + 1);

  function initial(entry: LibraryCase): Selection {
    const solver = pinned.get(entry.path);
    return solver ? { state: 'study', solver } : preferred(entry, words);
  }
  function browseCase(next: LibraryCase) {
    if (!next.states.length && !next.solvers.length) { void openEntry(next); return; }
    entry = next;
    study = initial(next).solver;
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
  /** Opens through `open`, showing how much of a case of `size` bytes has arrived, and returns focus where it was if it fails. */
  async function opened(key: string, size: number, open: (library: Library, reading: Reading) => Promise<boolean>) {
    if (opening || !library.value) return;
    const trigger = document.activeElement;
    opening = key; received = 0; total = size;
    try { await open(library.value, { signal: request.signal, progress: bytes => { received = bytes; } }); }
    finally {
      opening = '';
      await tick();
      if (trigger instanceof HTMLElement && trigger.isConnected &&
        (document.activeElement === document.body || document.activeElement instanceof HTMLDialogElement)) trigger.focus({ preventScroll: true });
    }
  }
  function openEntry(entry: LibraryCase, { state, solver } = initial(entry)) {
    return opened(entry.path, entry.size, (source, reading) =>
      state === 'study' && solver ? onsolver(source, solver, reading)
        : oncase(source, entry, { state: state === 'study' ? null : state, solver, ...reading }));
  }
</script>

{#snippet caseRow(item: LibraryCase)}
  <li>
    <button type="button" class="c-action library__entry" id={rowId(item.path)} title={item.path}
      aria-busy={opening === item.path} disabled={!!opening} onclick={() => browseCase(item)}>
      <Icon name="network" /><span class="library__title">{item.stem}</span>
      {#if item.states.length || item.solvers.length}<span class="library__next"><Icon name="next" /></span>{/if}
    </button>
    {#if opening === item.path && !detail}{@render progress()}{/if}
  </li>
{/snippet}

{#snippet progress()}
  <span class="library__progress" role="status">Opening… {sizeOf(received)} of {sizeOf(total)}</span>
{/snippet}

{#snippet stateRow(item: LibraryCase, state: Selection['state'], name: string)}
  <button type="button" class="c-action library__entry" disabled={!!opening}
    onclick={() => void openEntry(item, { state, solver: study })}>
    <Icon name="reference" /><span>{name}</span>
  </button>
{/snippet}

<Dialog label={detail && entry ? entry.stem : label} closeLabel="Close library" compact busy={!!opening}
  back={detail ? { label: 'Back to library', run: back } : undefined} {onclose}>
  <div class="library">
    <div class="library__pages" class:detail>
      <div class="library__page" inert={detail} aria-hidden={detail}>
        <SearchField bind:this={search} label="Find a case, state or study" placeholder="Find cases" bind:value={query} disabled={!!opening}
          onkeydown={event => {
            const first = favorites[0]?.entry ?? shown[0];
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
                    {#each favorites as favorite (favorite.entry.path)}{@render caseRow(favorite.entry)}{/each}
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
            {#if entry.solvers.length}
              <fieldset class="c-options" disabled={!!opening}>
                <legend>Study</legend>
                <label class="c-action"><input type="radio" name={id + '-study'} checked={!study} onchange={() => { study = null; }} />Default</label>
                {#each entry.solvers as file (file.path)}
                  <label class="c-action"><input type="radio" name={id + '-study'} checked={study?.path === file.path}
                    onchange={() => { study = file; }} /><span>{qualifier(file, entry, 'Saved study')}</span></label>
                {/each}
              </fieldset>
            {/if}
            <section aria-labelledby={id + '-states'} class:c-choice-group={entry.solvers.length > 0}>
              <h3 class="c-choice-label" id={id + '-states'}>Open with state</h3>
              {#if study}{@render stateRow(entry, 'study', 'From study')}{/if}
              {#each entry.states as file (file.path)}{@render stateRow(entry, file, qualifier(file, entry, 'Saved state'))}{/each}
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
  .library__entry { flex: 1; min-block-size: var(--control-height); padding-inline: var(--spacing-sm); }
  .library__entry :global(svg) { color: var(--color-text-3); }
  .library__title { min-width: 0; overflow: hidden; color: var(--color-text-1); text-overflow: ellipsis; white-space: nowrap; }
  .library__next { display: flex; margin-inline-start: auto; }
  .library__page fieldset { padding-inline: 0; }
  .library__page .c-action { overflow-wrap: anywhere; }
  .library__progress { margin-inline-start: var(--spacing-lg); color: var(--color-text-3); font: var(--type-caption); font-variant-numeric: tabular-nums; }
  .library__state { margin: var(--spacing-sm); color: var(--color-text-2); font: var(--type-compact); overflow-wrap: anywhere; }
  :global(:root[data-motion="reduce"]) .library__pages { transition: none; }
  @media (prefers-reduced-motion: reduce) { .library__pages { transition: none; } }
</style>
