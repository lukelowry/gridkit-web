<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import { applies, categories, preferenceFields, preferenceKeys } from '../preferences/definitions.js';
  import { createPreferences, type PreferencesState } from '../preferences/state.svelte.js';
  import type { CaseDocument } from '@gridkit/library';
  import type { Engine } from '@gridkit/solver';
  import { watchNotice } from '../ui/toasts.svelte.js';
  import { errorMessage } from '../ui/errors.js';
  import Dialog from '../ui/Dialog.svelte';
  import SearchField from '../ui/SearchField.svelte';
  import PreferenceControl from '../preferences/PreferenceControl.svelte';
  import Icon from '../ui/Icon.svelte';
  import type { Measure } from '../domain/measure.js';
  import ViewOptions from '../preferences/ViewOptions.svelte';
  import { monitorOptions } from '../preferences/renderer.js';
  import MappingSettings from '../mappings/MappingSettings.svelte';
  import AboutPanel from './AboutPanel.svelte';

  let { preferences, document, geographic, simulation = false, measure, band, engine, onpending, onclose }: {
    preferences: PreferencesState; document: CaseDocument; geographic: boolean; simulation?: boolean; measure?: Measure | undefined; band?: number | null | undefined;
    engine: Engine;
    onpending: (pending: boolean) => void; onclose: () => void;
  } = $props();
  const baseline = untrack(() => preferences.serialize());
  const draft = untrack(() => createPreferences(baseline, preferences.site));
  const dirty = $derived(draft.serialize() !== baseline);
  let advancedInvalid = $state(false);
  let mappingInvalid = $state(false), invalidFields = $state<Record<string, boolean>>({});
  let controlRevision = $state<Record<string, number>>({});
  const invalid = $derived(advancedInvalid || mappingInvalid || Object.values(invalidFields).some(Boolean));
  let error = $state('');
  watchNotice(() => error);
  const mappingPages = [
    { id: 'monitor', label: 'Monitor', icon: 'info' },
    { id: 'network-mappings', label: 'Network', icon: 'network' },
  ] as const;
  $effect(() => onpending(dirty || invalid));
  onDestroy(() => onpending(false));
  function close() { if ((!dirty && !invalid) || window.confirm('Discard settings changes?')) onclose(); }
  function apply() {
    error = '';
    try {
      if (invalid) {
        error = 'Resolve the settings errors before continuing.'; return;
      }
      if (dirty) preferences.apply(draft.serialize());
      onpending(false);
      onclose();
    } catch (cause) { error = errorMessage(cause, 'Could not apply changes.'); }
  }
  const id = $props.id();
  let query = $state('');
  let active = $state('appearance');
  let search = $state<SearchField>();
  let notice = $state('');
  const words = $derived(query.trim().toLowerCase().split(/\s+/).filter(Boolean));
  const showingMappings = $derived(mappingPages.some(page => page.id === active) && !words.length);
  const namespace = $derived(active === 'monitor' ? 'plot' : 'network');
  const monitor = $derived(monitorOptions(draft.site.plot, draft.ownMappings.plot));
  function replaceNamespace(value: unknown) {
    const next = { ...draft.ownMappings };
    if (value === undefined) delete next[namespace];
    else next[namespace] = value;
    draft.setMappings(next);
  }
  // Resetting remounts the page's editors, so an entry left unfinished goes with the settings it edited.
  let resets = $state(0);
  const resettable = $derived(draft.ownMappings[namespace] !== undefined || advancedInvalid || mappingInvalid);
  function resetMappings() { replaceNamespace(undefined); advancedInvalid = mappingInvalid = false; resets += 1; }
  const showingAbout = $derived(active === 'about' && !words.length);
  const matchingAbout = $derived(words.length > 0 && words.every(word =>
    'about software specifications version versions build gridkit web latkit svelte simulation engine sundials suitesparse'.includes(word)));
  // Dependent controls keep their place; availability follows the current settings.
  const shown = $derived(categories.map(category => ({
    ...category, keys: preferenceKeys.filter(key => {
      const item = preferenceFields[key];
      const text = `${category.label} ${item.group} ${item.label} ${key} ${item.kind === 'color' ? 'colour palette opacity' : ''} ${key === 'motion' ? 'animation accessibility' : ''} ${key === 'geography' ? 'borders map' : ''} ${key.startsWith('parallel') ? 'circuits lines' : ''} ${key.startsWith('flow') ? 'animation power' : ''}`.toLowerCase();
      return item.category === category.id && words.every(word => text.includes(word));
    }),
  })).filter(category => category.keys.length));
  const visible = $derived(words.length ? shown : shown.filter(category => category.id === active));
  const matchingPages = $derived(words.length ? mappingPages.filter(page => words.every(word => `${page.label} mappings`.toLowerCase().includes(word))) : []);
  const found = $derived(shown.reduce((count, category) => count + category.keys.length, 0) + matchingPages.length + Number(matchingAbout));
  function showPage(page: string) { active = page; query = ''; }
  async function reset(keys: Parameters<typeof draft.reset>[0], label: string, target: HTMLElement) {
    notice = '';
    draft.reset(keys);
    for (const key of typeof keys === 'string' ? [keys] : keys) controlRevision[key] = (controlRevision[key] ?? 0) + 1;
    await tick();
    target.focus({ preventScroll: true });
    notice = `${label} reset to default.`;
  }
</script>

<Dialog label="Settings" closeLabel="Close settings" onclose={close}>
  <div class="preferences-bar">
    <SearchField label="Search settings" bind:this={search} bind:value={query}>
      {#snippet trailing()}<span class="found" role="status">{query.trim() ? `${found} found` : ''}</span>{/snippet}
    </SearchField>
  </div>
  <p class="sr-only" role="status">{notice}</p>
  <div class="property-layout">
    <div class="section-picker">
      <Icon name={[...categories, ...mappingPages].find(page => page.id === active)?.icon ?? 'info'} />
      <select aria-label="Settings section" value={active} onchange={event => showPage(event.currentTarget.value)}>
        <optgroup label="Settings">{#each categories as category (category.id)}<option value={category.id}>{category.label}</option>{/each}</optgroup>
        <optgroup label="Mappings">{#each mappingPages as page (page.id)}<option value={page.id}>{page.label} mappings</option>{/each}</optgroup>
        <option value="about">About</option>
      </select>
    </div>
    <nav class="property-nav" aria-label="Preference categories">
      <div class="preference-links">
        {#each categories as category (category.id)}
          <button class="category-link" aria-current={!words.length && active === category.id ? 'true' : undefined}
            onclick={() => showPage(category.id)}><Icon name={category.icon} /><span>{category.label}</span></button>
        {/each}
      </div>
      <div class="mapping-links" role="group" aria-label="Mappings">
        <span class="group-label">Mappings</span>
        {#each mappingPages as page (page.id)}
          <button class="category-link" aria-label={`${page.label} mappings`} aria-current={showingMappings && active === page.id ? 'true' : undefined}
            onclick={() => showPage(page.id)}><Icon name={page.icon} /><span>{page.label}</span></button>
        {/each}
      </div>
      <div class="about-link">
        <button class="category-link" aria-current={showingAbout ? 'true' : undefined}
          onclick={() => showPage('about')}><Icon name="info" /><span>About</span></button>
      </div>
    </nav>
    {#if showingAbout}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (This read-only region needs focus for keyboard scrolling.) -->
      <div class="property-list c-scroll-region" role="region" aria-label="Software specifications" tabindex="0"><AboutPanel {engine} /></div>
    {/if}
    <div class="property-list c-scroll-region" hidden={!showingMappings}>
      <section aria-label={namespace === 'plot' ? 'Monitor settings' : 'Network mappings'}>
        <div class="property-heading">
          <h3>{namespace === 'plot' ? 'Monitor settings' : 'Network mappings'}</h3>
          <button disabled={!resettable} onclick={resetMappings}>Reset to defaults</button>
        </div>
        <fieldset aria-label="Mapping properties">
          {#key `${namespace}:${resets}`}
            {#if namespace === 'network'}
              <MappingSettings {document} preferences={draft} {geographic} {simulation} {measure} {band}
                value={draft.ownMappings} onchange={next => replaceNamespace(next.network)}
                oninvalid={value => { mappingInvalid = value; }} />
            {/if}
            <ViewOptions kind={namespace} own={draft.ownMappings[namespace]} {monitor} onchange={replaceNamespace} oninvalid={next => { advancedInvalid = next; }} />
          {/key}
        </fieldset>
      </section>
    </div>
    {#key `${active}:${words.length > 0}`}
      <div class="property-list c-scroll-region" hidden={showingMappings || showingAbout}>
          {#if matchingAbout}
            <button class="mapping-result" onclick={() => showPage('about')}><Icon name="info" />About</button>
          {/if}
          {#each matchingPages as page (page.id)}
            <button class="mapping-result" onclick={() => showPage(page.id)}><Icon name={page.icon} />{page.label} mappings</button>
          {/each}
          {#each visible as category (category.id)}
            <section aria-labelledby={`${id}-${category.id}`}>
              <div class="property-heading"><h3 id={`${id}-${category.id}`} tabindex="-1">{category.label}</h3>
                <button class="reset-section" aria-label={`Reset ${category.label} section`}
                  disabled={!preferenceKeys.some(key => preferenceFields[key].category === category.id && (draft.modified(key) || invalidFields[key]))}
                  onclick={event => reset(preferenceKeys.filter(key => preferenceFields[key].category === category.id), category.label,
                    event.currentTarget.parentElement!.querySelector('h3')!)}>Reset section</button>
              </div>
              {#each category.keys as key, index (key)}
                {@const preference = preferenceFields[key]}
                {@const value = draft.get(key)}
                {@const modified = draft.modified(key)}
                {@const control = `${id}-${key}`}
                {@const label = category.id === 'appearance' ? preference.label : `${category.label} ${preference.group} ${preference.label}`.replace(/  /g, ' ')}
                {#if preference.group && (index === 0 || preferenceFields[category.keys[index - 1]!].group !== preference.group)}<h4>{preference.group}</h4>{/if}
                <div class={['property-row preference', { 'preference-url': preference.kind === 'url' }]} data-modified={modified || undefined}
                  role="group" aria-label={label} tabindex="-1">
                  <div class="preference-name"><label for={control}>{preference.label}</label>
                    <button disabled={!modified && !invalidFields[key]} class="c-icon-btn reset" aria-label={`Reset ${label}`} title="Reset to default"
                      onclick={event => reset(key, label, event.currentTarget.closest<HTMLElement>('.preference')!)}><Icon name="undo" /></button>
                  </div>
                  <div class="property-control">{#key controlRevision[key] ?? 0}<PreferenceControl {preference} {value} {label} id={control} disabled={!applies(key, draft.value)} oninvalid={next => { invalidFields[key] = next; }} onchange={next => draft.set(key, next)} />{/key}</div>
                </div>
              {/each}
            </section>
          {/each}
          {#if !visible.length && !matchingPages.length && !matchingAbout}
            <div class="preferences-empty"><p>No settings found.</p><button onclick={() => { query = ''; search?.focus(); }}>Clear search</button></div>
          {/if}
      </div>
    {/key}
  </div>
  {#snippet footer()}
    {#if showingAbout && !dirty && !invalid}
      <button type="button" onclick={onclose}>Close</button>
    {:else}
      <button type="button" onclick={onclose}>Cancel</button>
      <button type="button" class="primary" title="Apply settings" disabled={!dirty || invalid} onclick={apply}>Apply</button>
    {/if}
  {/snippet}
</Dialog>

<style>
  .preferences-bar { padding: var(--spacing-sm) var(--spacing-md); border-bottom: 1px solid var(--color-border); }
  .found { color: var(--color-text-2); font: var(--type-caption); white-space: nowrap; }
  .preference[data-modified]::before { content: ''; position: absolute; inset-block: 4px; left: 0; width: 1px; background: var(--color-primary-text); }
  .preference-name { display: flex; align-items: center; gap: var(--spacing-2xs); min-width: 0; }
  .preference-url { grid-template-columns: minmax(0, 1fr); gap: var(--spacing-sm); padding-block: var(--spacing-md); }
  .reset { width: var(--control-height); height: var(--control-height); min-height: var(--control-height); flex-shrink: 0; }
  .reset :global(svg) { width: 12px; height: 12px; }
  .preferences-empty { color: var(--color-text-2); padding-block: var(--spacing-lg); }
  .mapping-links, .about-link { margin-top: var(--spacing-md); padding-top: var(--spacing-sm); border-top: 1px solid var(--color-border); }
  .group-label { display: block; padding: 0 var(--spacing-sm) var(--spacing-xs); color: var(--color-text-3); font: var(--type-caption); }
  .mapping-result { display: flex; align-items: center; gap: var(--spacing-sm); width: 100%; text-align: left; }
  .section-picker { display: none; }
  @media (max-width: 767px) {
    .property-nav { display: none; }
    .section-picker { display: flex; flex: none; align-items: center; gap: var(--spacing-sm); padding: var(--spacing-xs) var(--spacing-md); border-bottom: 1px solid var(--color-border); background: var(--color-surface-2); }
    .section-picker select { flex: 1; min-width: 0; }
    .section-picker :global(svg) { width: 14px; height: 14px; flex: none; }
  }

</style>
