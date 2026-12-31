<script lang="ts">
  import './settings.css';
  import { geographyOptions, networkApplies, networkFields, onEarth } from 'network';
  import NetworkAppearance from 'network/NetworkAppearance.svelte';
  import { applies } from 'preferences';
  import { tick, untrack } from 'svelte';
  import { errorMessage, getNotices } from 'ui';
  import Dialog from 'ui/Dialog.svelte';
  import Icon from 'ui/Icon.svelte';
  import SearchField from 'ui/SearchField.svelte';
  import SectionNav from 'ui/SectionNav.svelte';
  import { fields, sections, type AppFields, type AppPreferences, type SettingKey, type SiteRenderer } from '../preferences.js';
  import AboutPanel from './AboutPanel.svelte';
  import SettingControl from './SettingControl.svelte';
  import SettingsHeading from './SettingsHeading.svelte';

  let { preferences, site, geographic, versions, onclose }: {
    preferences: AppPreferences; site: SiteRenderer;
    /** Whether the case open places its buses on the earth. */
    geographic: boolean;
    /** The solver's parts, once it has answered. */
    versions: Readonly<Record<string, string>>;
    onclose: () => void;
  } = $props();
  const notices = getNotices(), draft = untrack(() => preferences.draft());
  const image = $derived(versions.Image);
  const components = $derived(Object.entries(versions).filter(([name]) => !['GridKit', 'Build', 'Image'].includes(name)));
  const maps = $derived(geographyOptions(site.geography, draft.value.geography));
  const drawn = $derived({ earth: onEarth(draft.value, geographic), filled: !!(maps.style?.land || maps.style?.water) });
  const enabled = (key: SettingKey) => key in networkFields
    ? networkApplies(key as keyof typeof networkFields, draft.value, drawn) : applies(fields[key], draft.value);
  let invalidFields = $state<Partial<Record<string, boolean>>>({});
  let controlRevision = $state<Partial<Record<string, number>>>({});
  const invalid = $derived(Object.values(invalidFields).some(Boolean));
  let error = $state('');
  notices.watch(() => error);
  function apply() {
    error = '';
    try {
      draft.apply();
      onclose();
    } catch (cause) { error = errorMessage(cause, 'Could not apply changes.'); }
  }
  const pages = [...sections, { id: 'about', label: 'About', icon: 'info' }] as const;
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
    `about software specifications version versions build gridkit web latkit svelte simulation solver ${image ? 'ghcr container image ' + image : ''} ${components.map(([name]) => name).join(' ')}`));
  // The network's theme, coordinates and mark styles are found together, as they are shown.
  const matchingStyles = $derived(words.length > 0 && matches('network theme coordinates geographic layout drawing axis buses branches style visible '
    + 'shape svg path symbol outline stroke glow radius opacity tint routing geodesic dashed edge attachment endpoint color colour transition blend '
    + 'label position size offset markers marker'));
  type Key = keyof AppFields & string;
  /** What people also call a setting. */
  const synonyms: Partial<Record<SettingKey, string>> = {
    motion: 'animation accessibility', frameRate: 'fps', geography: 'borders map', defaultProjection: 'camera',
    parallelBranches: 'circuits lines', parallelGap: 'circuits lines', flowSpacing: 'animation power', flowLength: 'animation power',
    flowWidth: 'animation power', flowColor: 'animation power',
  };
  const shown = $derived(sections.map(section => ({
    ...section, matches: section.keys.filter(key => {
      const item = fields[key];
      const kind = item.kind === 'color' ? 'colour palette opacity' : item.kind === 'palette' ? 'colour colormap ramp theme'
        : item.kind === 'choice' ? item.options.join(' ') : '';
      return matches(`${section.label} ${item.group} ${item.label} ${key} ${kind} ${synonyms[key] ?? ''}`);
    }),
  })).filter(section => section.matches.length || section.id === 'network' && matchingStyles));
  const visible = $derived(words.length ? shown : shown.filter(section => section.id === active));
  const found = $derived(shown.reduce((count, section) => count + section.matches.length, 0) + Number(matchingAbout) + Number(matchingStyles));
  /** Everything a section's own reset puts back: the network's styles and coordinates are not listed as the rest are. */
  const keysOf = ({ id, keys }: (typeof sections)[number]): readonly Key[] => id === 'network' ? Object.keys(networkFields) as Key[] : keys;
  function showPage(page: string) { active = page; query = ''; }
  let restored = $state(0);
  async function reset(keys: readonly Key[], label: string, target: HTMLElement) {
    draft.reset(keys);
    if (keys.includes('styles')) restored++;
    for (const key of keys) controlRevision[key] = (controlRevision[key] ?? 0) + 1;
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
      <div class="settings-sheet c-scroll-region" role="region" aria-label="Versions" tabindex="0"><AboutPanel {image} {components} /></div>
    {/if}
    {#key `${active}:${words.length > 0}`}
      <div class="settings-sheet c-scroll-region" hidden={showingAbout}>
          {#if matchingAbout}
            <button class="settings-result" onclick={() => showPage('about')}><Icon name="info" />About</button>
          {/if}
          {#each visible as section (section.id)}
            <section aria-labelledby={`${id}-${section.id}`}>
              <SettingsHeading id={`${id}-${section.id}`} label={section.label} resetLabel={`Reset ${section.label} section`}
                disabled={!keysOf(section).some(key => draft.modified(key) || invalidFields[key])
                  && !(section.id === 'network' && Object.entries(invalidFields).some(([key, bad]) => bad && !Object.hasOwn(fields, key)))}
                onreset={heading => reset(keysOf(section), section.label, heading)} />
              {#snippet rows(keys: readonly SettingKey[])}
                {#each keys as key, index (key)}
                  {@const setting = fields[key]}
                  {@const modified = draft.modified(key)}
                  {@const control = `${id}-${key}`}
                  {@const label = section.id === 'appearance' ? setting.label : `${section.label} ${setting.group} ${setting.label}`}
                  {#if setting.group && (index === 0 || fields[keys[index - 1]!].group !== setting.group)}<h4>{setting.group}</h4>{/if}
                  <div class="settings-row preference" role="group" aria-label={label} tabindex="-1">
                    <div class="preference-name"><label for={control}>{setting.label}</label>
                      <button disabled={!modified && !invalidFields[key]} class="c-icon-btn reset" aria-label={`Reset ${label}`} title="Reset to default"
                        onclick={event => reset([key], label, event.currentTarget.closest<HTMLElement>('.preference')!)}><Icon name="undo" /></button>
                    </div>
                    <div class="settings-control">
                      {#key controlRevision[key] ?? 0}
                        <SettingControl {setting} value={key === 'geography' ? maps.selected.key : draft.value[key]} {label} id={control} maps={maps.choices} disabled={!enabled(key)}
                          unavailable={key === 'defaultProjection' && !drawn.earth ? 'globe' : undefined}
                          oninvalid={next => { invalidFields[key] = next; }} onchange={next => draft.set({ [key]: next })} />
                      {/key}
                    </div>
                  </div>
                {/each}
              {/snippet}
              {#if section.id === 'network' && (!words.length || matchingStyles)}
                {#key restored}
                  <NetworkAppearance preferences={draft} onissue={(key, issue) => { invalidFields[key] = !!issue; }}>
                    {@render rows(section.matches.filter(key => fields[key].group === 'Layers'))}
                  </NetworkAppearance>
                {/key}
                {@render rows(section.matches.filter(key => fields[key].group !== 'Layers'))}
              {:else}
                {@render rows(section.matches)}
              {/if}
            </section>
          {/each}
          {#if !visible.length && !matchingAbout}
            <div class="preferences-empty"><p>No settings found.</p><button onclick={() => { query = ''; search?.focus(); }}>Clear search</button></div>
          {/if}
      </div>
    {/key}
  </div>
  {#snippet footer()}
    {#if showingAbout && !draft.changed && !invalid}
      <button type="button" onclick={onclose}>Close</button>
    {:else}
      <button type="button" onclick={onclose}>Cancel</button>
      <button type="button" class="primary" title="Apply settings" disabled={!draft.changed || invalid} onclick={apply}>Apply</button>
    {/if}
  {/snippet}
</Dialog>

<style>
  .preferences-bar { padding: var(--spacing-sm) var(--spacing-md); border-bottom: 1px solid var(--color-border); }
  .found { color: var(--color-text-2); font: var(--type-caption); white-space: nowrap; }
  .preferences-empty { color: var(--color-text-2); padding-block: var(--spacing-lg); }
  .settings-result { display: flex; align-items: center; gap: var(--spacing-sm); width: 100%; text-align: left; }
</style>
