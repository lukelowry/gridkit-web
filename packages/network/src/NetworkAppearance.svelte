<script lang="ts">
  import { equal } from 'formats';
  import type { Snippet } from 'svelte';
  import { getNotices } from 'ui';
  import IconButton from 'ui/IconButton.svelte';
  import BranchOptions from './BranchOptions.svelte';
  import BusOptions from './BusOptions.svelte';
  import type { NetworkPreferences, NetworkSettings } from './fields.js';
  import type { Mark } from './marks.js';
  import { restyled } from './styles.js';
  import { applyTheme, networkThemes, themeOf, type NetworkThemeName } from './themes.js';
  import type { Issue } from './values.js';

  let { preferences, onissue, children }: {
    preferences: NetworkPreferences;
    /** Hears of each field that holds something it cannot keep, until it does. */
    onissue: Issue;
    /** The settings listed between the coordinates and the marks. */
    children: Snippet;
  } = $props();
  const notices = getNotices(), id = $props.id();
  const { value, base } = $derived(preferences);
  /** Draws `mark` as the site has it, then keeps focus on its heading as the button hides. */
  function reset(mark: Mark, name: string, heading: HTMLElement) {
    const { [mark]: _, ...rest } = value.styles, given = base.styles[mark];
    preferences.set({ styles: { ...rest, ...given && { [mark]: given } } });
    heading.focus({ preventScroll: true });
    void notices.announce(`${name} reset to default.`);
  }
</script>

{#snippet marked(mark: Mark, name: string, options: Snippet)}
  <!-- Each mark's controls share their names with the other's, so each set is named by its heading. -->
  <div role="group" aria-labelledby={id + mark}>
    <div class="settings-group">
      <h4 id={id + mark} tabindex="-1">{name}</h4>
      <IconButton class="reset" label={`Reset ${name.toLowerCase()}`} icon="undo" title="Reset to default" disabled={equal(value.styles[mark], base.styles[mark])}
        onclick={event => reset(mark, name, event.currentTarget.previousElementSibling as HTMLElement)} />
    </div>
    {@render options()}
  </div>
{/snippet}

<!-- A theme writes the settings and styles below. Once any is changed, none is chosen. -->
<label class="settings-row">Theme
  <select aria-label="Network theme" value={themeOf(preferences) ?? ''} onchange={event => applyTheme(preferences, event.currentTarget.value as NetworkThemeName)}>
    <option value="" disabled>Custom</option>{#each Object.keys(networkThemes) as name (name)}<option value={name}>{name}</option>{/each}
  </select>
</label>
<label class="settings-row">Coordinates
  <select aria-label="Coordinates" value={value.coordinates}
    onchange={event => preferences.set({ coordinates: event.currentTarget.value as NetworkSettings['coordinates'] })}>
    <option value="automatic">Automatic</option><option value="plane">Network layout</option><option value="earth">Geographic</option>
  </select>
</label>
{#if value.coordinates === 'plane'}
  <label class="settings-row">Drawing Y axis
    <select aria-label="Drawing Y axis" value={value.planeY} onchange={event => preferences.set({ planeY: event.currentTarget.value as NetworkSettings['planeY'] })}>
      <option value="up">Up</option><option value="down">Down</option>
    </select>
  </label>
{/if}
{@render children()}
<!-- Buses first, as in Mappings. -->
{#snippet buses()}
  <BusOptions {onissue} style={value.styles.buses ?? {}} onchange={change => preferences.set({ styles: restyled(value.styles, 'buses', change) })} />
{/snippet}
{#snippet branches()}
  <BranchOptions {onissue} style={value.styles.branches ?? {}} onchange={change => preferences.set({ styles: restyled(value.styles, 'branches', change) })} />
{/snippet}
{@render marked('buses', 'Buses', buses)}
{@render marked('branches', 'Branches', branches)}
