<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import { applies, categories, preferenceFields, preferenceKeys } from '../preferences/definitions.js';
  import { createPreferences, type PreferencesState } from '../preferences/state.svelte.js';
  import type { Engine } from '@gridkit/solver';
  import { announce, watchNotice } from '../ui/toasts.svelte.js';
  import { errorMessage } from '../ui/errors.js';
  import Dialog from '../ui/Dialog.svelte';
  import SearchField from '../ui/SearchField.svelte';
  import PreferenceControl from '../preferences/PreferenceControl.svelte';
  import Icon from '../ui/Icon.svelte';
  import MonitorOptions from '../preferences/MonitorOptions.svelte';
  import { monitorOptions } from '../preferences/renderer.js';
  import type { MarkDefinition } from '../domain/views.js';
  import NetworkAppearance from '../preferences/NetworkAppearance.svelte';
  import AboutPanel from './AboutPanel.svelte';

  let { preferences, marks, engine, onpending, onclose }: {
    preferences: PreferencesState; marks: readonly MarkDefinition[];
    engine: Engine;
    onpending: (pending: boolean) => void; onclose: () => void;
  } = $props();
  const baseline = untrack(() => preferences.serialize());
  const draft = untrack(() => createPreferences(baseline, preferences.site));
  const dirty = $derived(draft.serialize() !== baseline);
  let advancedInvalid = $state(false);
  let invalidFields = $state<Record<string, boolean>>({});
  let controlRevision = $state<Record<string, number>>({});
  const invalid = $derived(advancedInvalid ||  Object.values(invalidFields).some(Boolean));
  let error = $state('');
  watchNotice(() => error);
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
  const words = $derived(query.trim().toLowerCase().split(/\s+/).filter(Boolean));
  const showingMonitor = $derived(active === 'monitor' && !words.length);
  const monitor = $derived(monitorOptions(draft.site.plot, draft.plot));
  let resets = $state(0);
  function resetMonitor() { draft.setPlot(undefined); advancedInvalid = false; resets++; }
  const showingAbout = $derived(active === 'about' && !words.length);
  const matchingAbout = $derived(words.length > 0 && words.every(word =>
    'about software specifications version versions build gridkit web latkit svelte simulation engine sundials suitesparse'.includes(word)));
  // Dependent controls keep their place; availability follows the current settings.
  const shown = $derived(categories.map(category => ({
    ...category, keys: preferenceKeys.filter(key => {
      const item = preferenceFields[key];
      const text = `${category.label} ${item.group} ${item.label} ${key} ${item.kind === 'color' ? 'colour palette opacity' : item.kind === 'palette' ? 'colour colormap ramp theme' : ''} ${key === 'motion' ? 'animation accessibility' : ''} ${key === 'geography' ? 'borders map' : ''} ${key.startsWith('parallel') ? 'circuits lines' : ''} ${key.startsWith('flow') ? 'animation power' : ''}`.toLowerCase();
      return item.category === category.id && words.every(word => text.includes(word));
    }),
  })).filter(category => category.keys.length));
  const visible = $derived(words.length ? shown : shown.filter(category => category.id === active));
  const matchingMonitor = $derived(words.length > 0 && words.every(word => 'monitor settings'.includes(word)));
  const found = $derived(shown.reduce((count, category) => count + category.keys.length, 0) + Number(matchingMonitor) + Number(matchingAbout));
  function showPage(page: string) { active = page; query = ''; }
  let restored = $state(0);
  async function reset(keys: Parameters<typeof draft.reset>[0], label: string, target: HTMLElement, appearance = false) {
    draft.reset(keys);
    if (appearance) { draft.resetAppearance(); restored++; }
    for (const key of typeof keys === 'string' ? [keys] : keys) controlRevision[key] = (controlRevision[key] ?? 0) + 1;
    await tick();
    target.focus({ preventScroll: true });
    void announce(`${label} reset to default.`);
  }
</script>

<Dialog label="Settings" closeLabel="Close settings" onclose={close}>
  <div class="preferences-bar">
    <SearchField label="Search settings" bind:this={search} bind:value={query}>
      {#snippet trailing()}<span class="found" role="status">{query.trim() ? `${found} found` : ''}</span>{/snippet}
    </SearchField>
  </div>
  <div class="property-layout">
    <div class="section-picker">
      <Icon name={categories.find(page => page.id === active)?.icon ?? 'info'} />
      <select aria-label="Settings section" value={active} onchange={event => showPage(event.currentTarget.value)}>
        <optgroup label="Settings">{#each categories as category (category.id)}<option value={category.id}>{category.label}</option>{/each}</optgroup>
        <option value="monitor">Monitor</option>
        <option value="about">About</option>
      </select>
    </div>
    <nav class="property-nav" aria-label="Preference categories">
      <div class="preference-links">
        {#each categories as category (category.id)}
          <button class="category-link" aria-current={!words.length && active === category.id ? 'true' : undefined}
            onclick={() => showPage(category.id)}><Icon name={category.icon} /><span>{category.label}</span></button>
        {/each}
        <button class="category-link" aria-current={showingMonitor ? 'true' : undefined} onclick={() => showPage('monitor')}><Icon name="info" />Monitor</button>
      </div>
      <div class="about-link">
        <button class="category-link" aria-current={showingAbout ? 'true' : undefined}
          onclick={() => showPage('about')}><Icon name="info" /><span>About</span></button>
      </div>
    </nav>
    {#if showingAbout}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (This read-only region needs focus for keyboard scrolling.) -->
      <div class="property-list c-scroll-region" role="region" aria-label="Versions" tabindex="0"><AboutPanel {engine} /></div>
    {/if}
    <div class="property-list c-scroll-region" hidden={!showingMonitor}>
      <section aria-label="Monitor settings">
        <div class="property-heading"><h3>Monitor</h3><button disabled={!draft.plot && !advancedInvalid} onclick={resetMonitor}>Reset to defaults</button></div>
        {#key resets}<MonitorOptions own={draft.plot} {monitor} onchange={draft.setPlot} oninvalid={next => { advancedInvalid = next; }} />{/key}
      </section>
    </div>
    {#key `${active}:${words.length > 0}`}
      <div class="property-list c-scroll-region" hidden={showingMonitor || showingAbout}>
          {#if matchingAbout}
            <button class="settings-result" onclick={() => showPage('about')}><Icon name="info" />About</button>
          {/if}
          {#if matchingMonitor}<button class="settings-result" onclick={() => showPage('monitor')}><Icon name="info" />Monitor</button>{/if}
          {#each visible as category (category.id)}
            <section aria-labelledby={`${id}-${category.id}`}>
              <div class="property-heading"><h3 id={`${id}-${category.id}`} tabindex="-1">{category.label}</h3>
                <button class="reset-section" aria-label={`Reset ${category.label} section`}
                  disabled={!preferenceKeys.some(key => preferenceFields[key].category === category.id && (draft.modified(key) || invalidFields[key]))
                    && !(category.id === 'network' && (draft.ownsAppearance || Object.entries(invalidFields).some(([key, bad]) => bad && !Object.hasOwn(preferenceFields, key))))}
                  onclick={event => reset(preferenceKeys.filter(key => preferenceFields[key].category === category.id), category.label,
                    event.currentTarget.parentElement!.querySelector('h3')!, category.id === 'network')}>Reset section</button>
              </div>
              {#if category.id === 'network' && !words.length}
                {#key restored}<NetworkAppearance {marks} preferences={draft} onissue={(key, issue) => { invalidFields[key] = !!issue; }} />{/key}
              {/if}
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
          {#if !visible.length && !Number(matchingMonitor) && !matchingAbout}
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
  .about-link { margin-top: var(--spacing-md); padding-top: var(--spacing-sm); border-top: 1px solid var(--color-border); }
  .settings-result { display: flex; align-items: center; gap: var(--spacing-sm); width: 100%; text-align: left; }
  .section-picker { display: none; }
  @media (max-width: 767px) {
    .property-nav { display: none; }
    .section-picker { display: flex; flex: none; align-items: center; gap: var(--spacing-sm); padding: var(--spacing-xs) var(--spacing-md); border-bottom: 1px solid var(--color-border); background: var(--color-surface-2); }
    .section-picker select { flex: 1; min-width: 0; }
    .section-picker :global(svg) { width: 14px; height: 14px; flex: none; }
  }

</style>
