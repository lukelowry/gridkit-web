<script lang="ts">
  import type { Snippet } from 'svelte';
  import { record } from 'formats';
  import {
    networkThemes, type InputIssue, type MarkDefinition,
    type NetworkThemeName, type PreferencesState,
  } from 'workspace';
  import { getWorkspace } from '../context.js';
  import IconButton from '../ui/IconButton.svelte';
  import MarkOptions from './MarkOptions.svelte';

  let { marks, preferences, onissue, children }: {
    marks: readonly MarkDefinition[]; preferences: PreferencesState; onissue: InputIssue; children: Snippet;
  } = $props();
  const { notices } = getWorkspace();
  const id = $props.id();
  const space = $derived(preferences.space);
  function setSpace(value: unknown) { preferences.setNetwork({ ...preferences.network, space: value }); }
  /** Drops every style this browser set on `mark`, then keeps focus on its heading as the reset hides. */
  function reset(mark: MarkDefinition, name: string, heading: HTMLElement) {
    preferences.resetStyles(mark.id);
    heading.focus({ preventScroll: true });
    void notices.announce(`${name} reset to default.`);
  }
</script>

<!-- A theme writes the settings and styles below; once any is changed, none is chosen. -->
<label class="settings-row">Theme
  <select aria-label="Network theme" value={preferences.networkTheme ?? ''} onchange={event => preferences.setTheme(event.currentTarget.value as NetworkThemeName)}>
    <option value="" disabled>Custom</option>{#each Object.keys(networkThemes) as name (name)}<option value={name}>{name}</option>{/each}
  </select>
</label>
<label class="settings-row">Coordinates
  <select aria-label="Coordinates" value={space === 'plane' || record(space)?.plane ? 'plane' : space === undefined ? '' : 'earth'}
    onchange={event => setSpace(event.currentTarget.value || undefined)}>
    <option value="">Automatic</option><option value="plane">Network layout</option><option value="earth">Geographic</option>
  </select>
</label>
{#if space === 'plane' || record(space)?.plane}
  <label class="settings-row">Drawing Y axis
    <select aria-label="Drawing Y axis" value={record(record(space)?.plane)?.y ?? 'up'} onchange={event => setSpace({ plane: { ...record(record(space)?.plane), y: event.currentTarget.value } })}>
      <option value="up">Up</option><option value="down">Down</option>
    </select>
  </label>
{/if}
{@render children()}
<!-- Buses first, as in Mappings. -->
{#each marks.toSorted((a, b) => Number(a.kind === 'edges') - Number(b.kind === 'edges')) as mark (mark.id)}
  {@const name = mark.id === 'buses' ? 'Buses' : mark.id === 'branches' ? 'Branches' : mark.id}
  <!-- Each mark's controls share their names with the other's, so each set is named by its heading. -->
  <div role="group" aria-labelledby={id + mark.id}>
    <div class="settings-group">
      <h4 id={id + mark.id} tabindex="-1">{name}</h4>
      <IconButton class="reset" label={`Reset ${name.toLowerCase()}`} icon="undo" title="Reset to default" disabled={!preferences.styles[mark.id]}
        onclick={event => reset(mark, name, event.currentTarget.previousElementSibling as HTMLElement)} />
    </div>
    <MarkOptions editor={preferences.editor(mark)} labelSize={preferences.value.networkFontSize} {onissue} />
  </div>
{/each}
