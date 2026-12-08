<script lang="ts">
  import { record } from '@gridkit/library';
  import type { MarkDefinition } from '../domain/views.js';
  import { orderedOptions, withOption } from '../mappings/resolve.js';
  import { announce } from '../ui/toasts.svelte.js';
  import IconButton from '../ui/IconButton.svelte';
  import MarkOptions from './MarkOptions.svelte';
  import type { InputIssue } from './appearance-value.js';
  import type { PreferencesState } from './state.svelte.js';
  import { networkThemes, type NetworkThemeName } from './themes.js';

  let { marks, preferences, onissue }: { marks: readonly MarkDefinition[]; preferences: PreferencesState; onissue: InputIssue } = $props();
  /** What latkit draws of an option a mark leaves unset, as the controls show it. */
  const unset: Readonly<Record<string, unknown>> = { visible: true, marker: 'ellipse', route: 'straight', dash: false, glow: null, meet: 'center' };
  /** The value at `path` of a mark's own options: `glow.radius`, `markers.0.at`. */
  const valueAt = (options: unknown, path: string) =>
    path.split('.').reduce<unknown>((node, key) => Array.isArray(node) ? node[Number(key)] : record(node)?.[key], options);
  const space = $derived(preferences.network?.space ?? preferences.site.network?.space);
  function setSpace(value: unknown) { preferences.setNetwork({ ...preferences.network, space: value }); }
  function editor(mark: MarkDefinition) {
    let options: Record<string, unknown> = { ...mark.options };
    for (const [key, value] of orderedOptions(preferences.styles[mark.id] ?? {})) options = withOption(options, key, value);
    // Set back to the mark's own, a style is dropped: the browser keeps only what differs.
    const set = (path: string, value: unknown) => preferences.setStyle(mark.id, path,
      JSON.stringify(value) === JSON.stringify(valueAt(mark.options, path) ?? unset[path]) ? undefined : value);
    // Stable slots let a browser add/remove a marker without storing its siblings' field expressions.
    const markers = Array.isArray(options.markers) ? options.markers : [];
    const slots = markers.flatMap((item, index) => item == null ? [] : [index]);
    if (mark.kind === 'edges') options.markers = slots.map(index => markers[index]);
    const inherited = mark.kind === 'edges' ? mark.options.markers?.length ?? 0 : 0;
    const current = { ...mark, options } as MarkDefinition;
    return { ...current, set,
      markerPath: (index: number) => 'markers.' + slots[index],
      addMarker: () => set('markers.' + markers.length, { marker: 'rectangle', at: 0.5 }),
      removeMarker: (index: number) => set('markers.' + slots[index], slots[index]! < inherited ? null : undefined),
    };
  }
  /** Drops every style this browser set on `mark`, then keeps focus on its heading as the reset hides. */
  function reset(mark: MarkDefinition, name: string, heading: HTMLElement) {
    for (const path of Object.keys(preferences.styles[mark.id] ?? {})) preferences.setStyle(mark.id, path, undefined);
    heading.focus({ preventScroll: true });
    void announce(`${name} reset to default.`);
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
<!-- Buses first, as Mappings and Scales list them. -->
{#each marks.toSorted((a, b) => Number(a.kind === 'edges') - Number(b.kind === 'edges')) as mark (mark.id)}
  {@const name = mark.id === 'buses' ? 'Buses' : mark.id === 'branches' ? 'Branches' : mark.id}
  <div class="settings-group">
    <h4 tabindex="-1">{name}</h4>
    <IconButton class="reset" label={`Reset ${name.toLowerCase()}`} icon="undo" title="Reset to default" disabled={!preferences.styles[mark.id]}
      onclick={event => reset(mark, name, event.currentTarget.previousElementSibling as HTMLElement)} />
  </div>
  <MarkOptions editor={editor(mark)} labelSize={preferences.value.networkFontSize} {onissue} />
{/each}
