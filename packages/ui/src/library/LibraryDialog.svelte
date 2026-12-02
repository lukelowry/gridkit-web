<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import type { Library, LibraryCase, LibraryFile, Reading } from '@gridkit/library';
  import { watchNotice } from '../ui/toasts.svelte.js';
  import type { Connection } from '../services/connection.svelte.js';
  import Dialog from '../ui/Dialog.svelte';
  import Icon from '../ui/Icon.svelte';
  import SearchField from '../ui/SearchField.svelte';
  import { casesOf } from './cases.svelte.js';
  import { favoritesIn, grouped, matches, preferred, sizeOf, wordsOf, type Favorite } from './choices.js';

  interface Choice { readonly state: LibraryFile | null; readonly solver: LibraryFile | null }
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
  const groups = $derived(grouped(shown));
  const favoritePaths = $derived(new Set(cases?.favorites));
  const favorites = $derived(cases && !words.length ? favoritesIn(cases.cases, cases.favorites) : []);
  /** The row whose choices are shown, and what they are. */
  let selected = $state(''), choice = $state.raw<Choice>({ state: null, solver: null });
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

  /** The id of a row's choices: paths hold spaces, which an id may not. */
  const region = (key: string) => `${id}-${encodeURIComponent(key).replaceAll('%', '_')}`;
  const qualifier = (file: LibraryFile, entry: LibraryCase) => file.stem === entry.stem ? file.stem : file.stem.slice(entry.stem.length + 1);
  const counted = (count: number, one: string, many: string) => count ? [`${count} ${count === 1 ? one : many}`] : [];
  const summary = (entry: LibraryCase) => [...counted(entry.states.length, 'state', 'states'), ...counted(entry.solvers.length, 'study', 'studies'),
    sizeOf(entry.size)].join(' · ');

  function select(key: string, entry: LibraryCase) {
    if (selected === key) { selected = ''; return; }
    selected = key; choice = preferred(entry, words);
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
  const openCase = (key: string, entry: LibraryCase, chosen: Choice = preferred(entry, words)) =>
    opened(key, entry.size, (source, reading) => oncase(source, entry, { ...chosen, ...reading }));
  const openSolver = (key: string, { entry, solver }: Favorite & { solver: LibraryFile }) =>
    opened(key, entry.size, (source, reading) => onsolver(source, solver, reading));
</script>

{#snippet caseRow(entry: LibraryCase, key: string)}
  {@const expanded = selected === key}
  {@const favorite = favoritePaths.has(entry.path)}
  <li>
    <button type="button" class={['c-action library__entry', { favorite }]} aria-expanded={expanded} aria-controls={expanded ? region(key) : undefined}
      aria-busy={opening === key} disabled={!!opening} title={entry.path} onclick={() => select(key, entry)} ondblclick={() => void openCase(key, entry)}>
      <Icon name={favorite ? 'star' : 'file'} />
      <span class="library__title">{entry.stem}</span>
      <span class="library__meta">{summary(entry)}</span>
    </button>
    {#if expanded}
      <div class="library__choices" id={region(key)}>
        <fieldset class="c-options" disabled={!!opening}>
          <legend>Starts from</legend>
          {#each entry.states as file (file.path)}
            <label class="c-action"><input type="radio" name={`${id}-${key}-state`} checked={choice.state?.path === file.path}
              onchange={() => { choice = { ...choice, state: file }; }} /><span>{qualifier(file, entry)}</span></label>
          {/each}
          <label class="c-action"><input type="radio" name={`${id}-${key}-state`} checked={!choice.state}
            onchange={() => { choice = { ...choice, state: null }; }} /><span>None: buses start at 1.0∠0</span></label>
        </fieldset>
        {#if entry.solvers.length}
          <fieldset class="c-options" disabled={!!opening}>
            <legend>Study</legend>
            <label class="c-action"><input type="radio" name={`${id}-${key}-solver`} checked={!choice.solver}
              onchange={() => { choice = { ...choice, solver: null }; }} /><span>Default</span></label>
            {#each entry.solvers as solver (solver.path)}
              <label class="c-action"><input type="radio" name={`${id}-${key}-solver`} checked={choice.solver?.path === solver.path}
                onchange={() => { choice = { ...choice, solver }; }} /><span>{qualifier(solver, entry)}</span></label>
            {/each}
          </fieldset>
        {/if}
        <div class="library__open">
          <span class="library__progress" role="status">{opening === key ? `Opening… ${sizeOf(received)} of ${sizeOf(total)}` : ''}</span>
          <button type="button" class="primary" disabled={!!opening} onclick={() => void openCase(key, entry, choice)}>Open</button>
        </div>
      </div>
    {:else if opening === key}
      <span class="library__progress" role="status">Opening… {sizeOf(received)} of {sizeOf(total)}</span>
    {/if}
  </li>
{/snippet}

{#snippet footer()}
  <span class="library__count" role="status">{cases?.reading ? `Reading the library… ${shown.length} ${shown.length === 1 ? 'case' : 'cases'}`
    : `${shown.length} ${shown.length === 1 ? 'case' : 'cases'}`}</span>
{/snippet}

<Dialog {label} closeLabel="Close library" compact busy={!!opening} footer={cases ? footer : undefined} {onclose}>
  <div class="library">
    <SearchField label="Find a case, state or study" bind:value={query} disabled={!!opening}
      onkeydown={event => {
        const first = shown[0];
        if (event.key === 'Enter' && first) { event.preventDefault(); void openCase(first.path, first); }
      }} />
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
                {#each favorites as favorite (favorite.solver?.path ?? favorite.entry.path)}
                  {@const key = `favorite:${favorite.solver?.path ?? favorite.entry.path}`}
                  {#if favorite.solver}
                    {@const solver = favorite.solver}
                    <li>
                      <button type="button" class="c-action library__entry favorite" aria-busy={opening === key} disabled={!!opening} title={solver.path}
                        onclick={() => void openSolver(key, { ...favorite, solver })}>
                        <Icon name="star" />
                        <span class="library__title">{favorite.entry.stem} · {qualifier(solver, favorite.entry)}</span>
                        <span class="library__meta">Study</span>
                      </button>
                      {#if opening === key}<span class="library__progress" role="status">Opening… {sizeOf(received)} of {sizeOf(total)}</span>{/if}
                    </li>
                  {:else}
                    {@render caseRow(favorite.entry, key)}
                  {/if}
                {/each}
              </ul>
            </li>
          {/if}
          {#each groups as group (group.folder)}
            <li class="library__group">
              {#if group.folder || favorites.length}<h3 class="library__folder">{group.folder.replace(/\/$/, '') || label}</h3>{/if}
              <ul aria-label={group.folder.replace(/\/$/, '') || label}>
                {#each group.cases as entry (entry.path)}{@render caseRow(entry, entry.path)}{/each}
              </ul>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  </div>
</Dialog>

<style>
  .library { display: flex; flex-direction: column; block-size: 32rem; min-block-size: 0; gap: var(--spacing-sm); padding: var(--spacing-md); }
  .library__content { flex: 1; }
  ul { margin: 0; padding: 0; list-style: none; }
  .library__group + .library__group { margin-block-start: var(--spacing-sm); }
  .library__folder { margin: 0; padding: var(--spacing-xs) var(--spacing-sm); color: var(--color-text-3); font: var(--type-caption); overflow-wrap: anywhere; }
  .library__entry { padding-inline: var(--spacing-sm); }
  .library__entry :global(svg) { color: var(--color-text-3); }
  .library__entry.favorite :global(svg) { color: var(--color-text-1); fill: currentColor; }
  .library__entry[aria-expanded="true"] { background: var(--color-row-hover); }
  .library__title { min-width: 0; overflow: hidden; color: var(--color-text-1); text-overflow: ellipsis; white-space: nowrap; }
  .library__meta { flex: none; margin-left: auto; color: var(--color-text-3); font: var(--type-caption); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .library__choices { display: grid; gap: var(--spacing-xs); margin: var(--spacing-2xs) 0 var(--spacing-sm) var(--spacing-lg); }
  .library__choices .c-options { padding-block: 0; }
  .library__open { display: flex; align-items: center; justify-content: flex-end; gap: var(--spacing-sm); }
  .library__progress, .library__count { color: var(--color-text-3); font: var(--type-caption); font-variant-numeric: tabular-nums; }
  .library__progress { margin-inline-start: var(--spacing-lg); }
  .library__open .library__progress { margin: 0; }
  .library__state { margin: var(--spacing-sm); color: var(--color-text-2); font: var(--type-compact); overflow-wrap: anywhere; }
</style>
