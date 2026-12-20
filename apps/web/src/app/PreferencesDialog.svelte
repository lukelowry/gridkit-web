<script lang="ts">
  import '../preferences/settings.css';
  import SettingsHeading from '../preferences/SettingsHeading.svelte';
  import { tick, untrack } from 'svelte';
  import {
    applies, categories, createPreferences, errorMessage, preferenceFields, preferenceKeys,
  } from 'workspace';
  import { getSession, getWorkspace } from '../context.js';
  import { page } from '../page.js';
  import Dialog from '../ui/Dialog.svelte';
  import SearchField from '../ui/SearchField.svelte';
  import SectionNav from '../ui/SectionNav.svelte';
  import PreferenceControl from '../preferences/PreferenceControl.svelte';
  import Icon from '../ui/Icon.svelte';
  import NetworkAppearance from '../preferences/NetworkAppearance.svelte';
  import AboutPanel from './AboutPanel.svelte';

  let { onclose }: { onclose: () => void } = $props();
  const { notices, preferences, solvers } = getWorkspace(), session = getSession();
  // The marks the network draws of the open case, as the site sets them.
  const marks = $derived(preferences.siteMarks(session.document));
  const engine = $derived(Object.fromEntries(solvers.all.flatMap(({ choice, connection }) =>
    Object.entries(connection.value?.engine ?? {}).map(([component, version]) =>
      [solvers.all.length > 1 ? choice.name + ' / ' + component : component, version]))));
  const baseline = untrack(() => preferences.serialize());
  const draft = untrack(() => createPreferences(page, baseline, preferences.site));
  const dirty = $derived(draft.serialize() !== baseline);
  let invalidFields = $state<Record<string, boolean>>({});
  let controlRevision = $state<Record<string, number>>({});
  const invalid = $derived(Object.values(invalidFields).some(Boolean));
  let error = $state('');
  notices.watch(() => error);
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
  const pages = [...categories, { id: 'about', label: 'About', icon: 'info' }] as const;
  const id = $props.id();
  let query = $state('');
  let active = $state('appearance');
  let search = $state<SearchField>();
  const terms = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const words = $derived(terms(query));
  /** Whether every word searched for begins a word of `text`. */
  const matches = (text: string) => { const within = ' ' + terms(text).join(' '); return words.every(word => within.includes(' ' + word)); };
  const showingAbout = $derived(active === 'about' && !words.length);
  const matchingAbout = $derived(words.length > 0 && matches(
    `about software specifications version versions build gridkit web latkit svelte simulation solver ${Object.keys(engine).join(' ')}`));
  // The network's theme, coordinates and mark styles are found together, as they are shown.
  const matchingStyles = $derived(words.length > 0 && matches('network theme coordinates geographic layout drawing axis buses branches style visible '
    + 'shape svg path symbol outline stroke glow radius opacity tint routing geodesic dashed edge attachment endpoint color colour transition blend '
    + 'label position size offset markers marker'));
  // Dependent controls keep their place; availability follows the current settings.
  const shown = $derived(categories.map(category => ({
    ...category, keys: preferenceKeys.filter(key => {
      const item = preferenceFields[key];
      const text = `${category.label} ${item.group} ${item.label} ${key} ${item.kind === 'color' ? 'colour palette opacity' : item.kind === 'palette' ? 'colour colormap ramp theme' : ''} ${key === 'motion' ? 'animation accessibility' : ''} ${key === 'frameRate' ? 'fps' : ''} ${key === 'geography' ? 'borders map' : ''} ${key.startsWith('parallel') ? 'circuits lines' : ''} ${key.startsWith('flow') ? 'animation power' : ''}`;
      return item.category === category.id && matches(text);
    }),
  })).filter(category => category.keys.length || category.id === 'network' && matchingStyles));
  const visible = $derived(words.length ? shown : shown.filter(category => category.id === active));
  const found = $derived(shown.reduce((count, category) => count + category.keys.length, 0) + Number(matchingAbout) + Number(matchingStyles));
  function showPage(page: string) { active = page; query = ''; }
  let restored = $state(0);
  async function reset(keys: Parameters<typeof draft.reset>[0], label: string, target: HTMLElement, appearance = false) {
    draft.reset(keys);
    if (appearance) { draft.resetAppearance(); restored++; }
    for (const key of typeof keys === 'string' ? [keys] : keys) controlRevision[key] = (controlRevision[key] ?? 0) + 1;
    await tick();
    target.focus({ preventScroll: true });
    void notices.announce(`${label} reset to default.`);
  }
</script>

<Dialog label="Settings" closeLabel="Close settings" {onclose}>
  <div class="preferences-bar">
    <SearchField label="Search settings" bind:this={search} bind:value={query}>
      {#snippet trailing()}<span class="found" role="status">{query.trim() ? `${found} found` : ''}</span>{/snippet}
    </SearchField>
  </div>
  <div class="property-layout">
    <SectionNav label="Settings section" sections={pages} active={words.length ? undefined : active} onselect={showPage} />
    {#if showingAbout}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (This read-only region needs focus for keyboard scrolling.) -->
      <div class="settings-sheet c-scroll-region" role="region" aria-label="Versions" tabindex="0"><AboutPanel {engine} /></div>
    {/if}
    {#key `${active}:${words.length > 0}`}
      <div class="settings-sheet c-scroll-region" hidden={showingAbout}>
          {#if matchingAbout}
            <button class="settings-result" onclick={() => showPage('about')}><Icon name="info" />About</button>
          {/if}
          {#each visible as category (category.id)}
            <section aria-labelledby={`${id}-${category.id}`}>
              <SettingsHeading id={`${id}-${category.id}`} label={category.label} resetLabel={`Reset ${category.label} section`}
                disabled={!preferenceKeys.some(key => preferenceFields[key].category === category.id && (draft.modified(key) || invalidFields[key]))
                  && !(category.id === 'network' && (draft.ownsAppearance || Object.entries(invalidFields).some(([key, bad]) => bad && !Object.hasOwn(preferenceFields, key))))}
                onreset={heading => reset(preferenceKeys.filter(key => preferenceFields[key].category === category.id), category.label, heading, category.id === 'network')} />
              {#if category.id === 'network' && (!words.length || matchingStyles)}
                {#key restored}<NetworkAppearance {marks} preferences={draft} onissue={(key, issue) => { invalidFields[key] = !!issue; }} />{/key}
              {/if}
              {#each category.keys as key, index (key)}
                {@const preference = preferenceFields[key]}
                {@const value = draft.get(key)}
                {@const modified = draft.modified(key)}
                {@const control = `${id}-${key}`}
                {@const label = category.id === 'appearance' ? preference.label : `${category.label} ${preference.group} ${preference.label}`.replace(/  /g, ' ')}
                {#if preference.group && (index === 0 || preferenceFields[category.keys[index - 1]!].group !== preference.group)}<h4>{preference.group}</h4>{/if}
                <div class="settings-row preference" role="group" aria-label={label} tabindex="-1">
                  <div class="preference-name"><label for={control}>{preference.label}</label>
                    <button disabled={!modified && !invalidFields[key]} class="c-icon-btn reset" aria-label={`Reset ${label}`} title="Reset to default"
                      onclick={event => reset(key, label, event.currentTarget.closest<HTMLElement>('.preference')!)}><Icon name="undo" /></button>
                  </div>
                  <div class="settings-control">{#key controlRevision[key] ?? 0}<PreferenceControl {preference} {value} {label} id={control} disabled={!applies(key, draft.value)} oninvalid={next => { invalidFields[key] = next; }} onchange={next => draft.set(key, next)} />{/key}</div>
                </div>
              {/each}
            </section>
          {/each}
          {#if !visible.length && !matchingAbout}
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
</style>
