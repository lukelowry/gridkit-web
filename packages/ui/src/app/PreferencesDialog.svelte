<script lang="ts">
  import '../preferences/settings.css';
  import SettingsHeading from '../preferences/SettingsHeading.svelte';
  import { tick, untrack } from 'svelte';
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

  let { preferences, marks, engine, onclose }: {
    preferences: PreferencesState; marks: readonly MarkDefinition[];
    engine: Engine;
    onclose: () => void;
  } = $props();
  const baseline = untrack(() => preferences.serialize());
  const draft = untrack(() => createPreferences(baseline, preferences.site));
  const dirty = $derived(draft.serialize() !== baseline);
  let advancedInvalid = $state(false);
  let invalidFields = $state<Record<string, boolean>>({});
  let controlRevision = $state<Record<string, number>>({});
  const invalid = $derived(advancedInvalid || Object.values(invalidFields).some(Boolean));
  let error = $state('');
  watchNotice(() => error);
  function apply() {
    error = '';
    try {
      if (invalid) {
        error = 'Resolve the settings errors before continuing.'; return;
      }
      if (dirty) preferences.apply(draft.serialize());
      onclose();
    } catch (cause) { error = errorMessage(cause, 'Could not apply changes.'); }
  }
  const pages = [...categories, { id: 'monitor', label: 'Monitor', icon: 'solver' }, { id: 'about', label: 'About', icon: 'info' }] as const;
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

<Dialog label="Settings" closeLabel="Close settings" {onclose}>
  <div class="preferences-bar">
    <SearchField label="Search settings" bind:this={search} bind:value={query}>
      {#snippet trailing()}<span class="found" role="status">{query.trim() ? `${found} found` : ''}</span>{/snippet}
    </SearchField>
  </div>
  <div class="property-layout">
    <div class="section-picker">
      <Icon name={pages.find(page => page.id === active)!.icon} />
      <select aria-label="Settings section" value={active} onchange={event => showPage(event.currentTarget.value)}>
        {#each pages as page (page.id)}<option value={page.id}>{page.label}</option>{/each}
      </select>
    </div>
    <nav class="property-nav" aria-label="Preference categories">
      {#each pages as page (page.id)}
        <button class="category-link" aria-current={!words.length && active === page.id ? 'true' : undefined}
          onclick={() => showPage(page.id)}><Icon name={page.icon} /><span>{page.label}</span></button>
      {/each}
    </nav>
    {#if showingAbout}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (This read-only region needs focus for keyboard scrolling.) -->
      <div class="settings-sheet c-scroll-region" role="region" aria-label="Versions" tabindex="0"><AboutPanel {engine} /></div>
    {/if}
    <div class="settings-sheet c-scroll-region" hidden={!showingMonitor}>
      <section aria-label="Monitor settings">
        <SettingsHeading label="Monitor" resetLabel="Reset to defaults" disabled={!draft.plot && !advancedInvalid}
          onreset={heading => { resetMonitor(); heading.focus(); }} />
        {#key resets}<MonitorOptions own={draft.plot} {monitor} onchange={draft.setPlot} oninvalid={next => { advancedInvalid = next; }} />{/key}
      </section>
    </div>
    {#key `${active}:${words.length > 0}`}
      <div class="settings-sheet c-scroll-region" hidden={showingMonitor || showingAbout}>
          {#if matchingAbout}
            <button class="settings-result" onclick={() => showPage('about')}><Icon name="info" />About</button>
          {/if}
          {#if matchingMonitor}<button class="settings-result" onclick={() => showPage('monitor')}><Icon name="info" />Monitor</button>{/if}
          {#each visible as category (category.id)}
            <section aria-labelledby={`${id}-${category.id}`}>
              <SettingsHeading id={`${id}-${category.id}`} label={category.label} resetLabel={`Reset ${category.label} section`}
                disabled={!preferenceKeys.some(key => preferenceFields[key].category === category.id && (draft.modified(key) || invalidFields[key]))
                  && !(category.id === 'network' && (draft.ownsAppearance || Object.entries(invalidFields).some(([key, bad]) => bad && !Object.hasOwn(preferenceFields, key))))}
                onreset={heading => reset(preferenceKeys.filter(key => preferenceFields[key].category === category.id), category.label, heading, category.id === 'network')} />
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
                <div class="settings-row preference" data-modified={modified || undefined}
                  role="group" aria-label={label} tabindex="-1">
                  <div class="preference-name"><label for={control}>{preference.label}</label>
                    <button disabled={!modified && !invalidFields[key]} class="c-icon-btn reset" aria-label={`Reset ${label}`} title="Reset to default"
                      onclick={event => reset(key, label, event.currentTarget.closest<HTMLElement>('.preference')!)}><Icon name="undo" /></button>
                  </div>
                  <div class="settings-control">{#key controlRevision[key] ?? 0}<PreferenceControl {preference} {value} {label} id={control} disabled={!applies(key, draft.value)} oninvalid={next => { invalidFields[key] = next; }} onchange={next => draft.set(key, next)} />{/key}</div>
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
  .preferences-empty { color: var(--color-text-2); padding-block: var(--spacing-lg); }
  .settings-result { display: flex; align-items: center; gap: var(--spacing-sm); width: 100%; text-align: left; }
  .section-picker { display: none; }
  @media (max-width: 767px) {
    .property-nav { display: none; }
    .section-picker { display: flex; flex: none; align-items: center; gap: var(--spacing-sm); padding: var(--spacing-xs) var(--spacing-md); border-bottom: 1px solid var(--color-border); background: var(--color-surface-2); }
    .section-picker select { flex: 1; min-width: 0; }
    .section-picker :global(svg) { width: 14px; height: 14px; flex: none; }
  }

</style>
