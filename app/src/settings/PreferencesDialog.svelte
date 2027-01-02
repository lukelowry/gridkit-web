<script lang="ts">
  import { geographyOptions, networkApplies, networkFields, onEarth, type NetworkColors } from 'network';
  import NetworkAppearance from 'network/NetworkAppearance.svelte';
  import { applies } from 'preferences';
  import { tick } from 'svelte';
  import { getNotices } from 'ui';
  import Dialog from 'ui/Dialog.svelte';
  import Icon from 'ui/Icon.svelte';
  import IconButton from 'ui/IconButton.svelte';
  import PropertyRow from 'ui/PropertyRow.svelte';
  import SearchField from 'ui/SearchField.svelte';
  import SectionNav from 'ui/SectionNav.svelte';
  import { fields, sections, type AppFields, type AppPreferences, type SettingKey, type SiteRenderer } from '../preferences.js';
  import AboutPanel from './AboutPanel.svelte';
  import SettingControl from './SettingControl.svelte';
  import SettingsHeading from './SettingsHeading.svelte';

  let { preferences, site, geographic, colors, versions, onclose }: {
    preferences: AppPreferences; site: SiteRenderer;
    /** What the network draws in. */
    colors: NetworkColors;
    /** Whether the case open places its buses on the earth. */
    geographic: boolean;
    /** The solver's version and its components', once it has answered. */
    versions: Readonly<Record<string, string>>;
    onclose: () => void;
  } = $props();
  const notices = getNotices(), { value } = $derived(preferences);
  const maps = $derived(geographyOptions(site.geography, value.geography));
  const drawn = $derived({ earth: onEarth(value, geographic), filled: !!(maps.style?.land || maps.style?.water) });
  const enabled = (key: SettingKey) => key in networkFields
    ? networkApplies(key as keyof typeof networkFields, value, drawn) : applies(fields[key], value);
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
    `about software specifications version versions build gridkit web latkit svelte simulation solver ${Object.keys(versions).join(' ')}`));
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
  async function reset(keys: readonly Key[], label: string, target: HTMLElement) {
    preferences.reset(keys);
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
  <div class="property-layout" style:--property-columns="minmax(0, 1fr) minmax(0, min(46%, 19rem))">
    <SectionNav label="Settings section" sections={pages} active={words.length ? undefined : active} onselect={showPage} />
    {#if showingAbout}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (This read-only region needs focus for keyboard scrolling.) -->
      <div class="property-list c-scroll-region" role="region" aria-label="Versions" tabindex="0"><AboutPanel {versions} /></div>
    {/if}
    {#key `${active}:${words.length > 0}`}
      <div class="property-list c-scroll-region" hidden={showingAbout}>
          {#if matchingAbout}
            <button type="button" class="c-action" onclick={() => showPage('about')}><Icon name="info" />About</button>
          {/if}
          {#each visible as section (section.id)}
            <section aria-labelledby={`${id}-${section.id}`}>
              <SettingsHeading id={`${id}-${section.id}`} label={section.label} resetLabel={`Reset ${section.label} section`}
                disabled={!keysOf(section).some(key => preferences.modified(key))}
                onreset={heading => reset(keysOf(section), section.label, heading)} />
              {#snippet rows(keys: readonly SettingKey[])}
                {#each keys as key, index (key)}
                  {@const setting = fields[key]}
                  {@const control = `${id}-${key}`}
                  {@const label = section.id === 'appearance' ? setting.label : `${section.label} ${setting.group} ${setting.label}`}
                  {#if setting.group && (index === 0 || fields[keys[index - 1]!].group !== setting.group)}<h4>{setting.group}</h4>{/if}
                  <div class="preference" role="group" aria-label={label} tabindex="-1">
                    <IconButton class="reset" label={`Reset ${label}`} icon="undo" title="Reset to default" disabled={!preferences.modified(key)}
                      onclick={event => reset([key], label, event.currentTarget.closest<HTMLElement>('.preference')!)} />
                    <PropertyRow label={setting.label} id={control}>
                      <SettingControl {setting} value={key === 'geography' ? maps.selected.key : value[key]} {label} id={control} unset={key in colors ? colors[key as keyof NetworkColors] : undefined} maps={maps.choices} disabled={!enabled(key)}
                        unavailable={key === 'defaultProjection' && !drawn.earth ? 'globe' : undefined}
                        onchange={next => preferences.set({ [key]: next })} />
                    </PropertyRow>
                  </div>
                {/each}
              {/snippet}
              {#if section.id === 'network' && (!words.length || matchingStyles)}
                <NetworkAppearance {preferences} {colors}>
                  {@render rows(section.matches.filter(key => fields[key].group === 'Layers'))}
                </NetworkAppearance>
                {@render rows(section.matches.filter(key => fields[key].group !== 'Layers'))}
              {:else}
                {@render rows(section.matches)}
              {/if}
            </section>
          {/each}
          {#if !visible.length && !matchingAbout}
            <div class="preferences-empty"><p class="c-empty">No settings found</p><button type="button" class="secondary" onclick={() => { query = ''; search?.focus(); }}>Clear search</button></div>
          {/if}
      </div>
    {/key}
  </div>
</Dialog>

<style>
  .preferences-bar { padding: var(--spacing-2xs) var(--spacing-lg) var(--spacing-xs); }
  /* A setting's reset stands at the end of its name, over the row and not of it: its press is its own. */
  .preference { display: grid; grid-template-columns: var(--property-columns); column-gap: var(--spacing-md); align-items: center; }
  .preference > :global(.property-row) { grid-area: 1 / 1 / auto / -1; }
  .preference > :global(.reset) { grid-area: 1 / 1; justify-self: end; z-index: 1; }
  .preference :global(.property-label) { padding-inline-end: calc(var(--control-height) + var(--spacing-xs)); }
  .found { color: var(--color-text-2); font: var(--type-caption); white-space: nowrap; }
  .preferences-empty { display: grid; justify-items: start; gap: var(--spacing-md); padding-block: var(--spacing-lg); }
</style>
