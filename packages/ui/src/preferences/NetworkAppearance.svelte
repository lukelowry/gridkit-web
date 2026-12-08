<script lang="ts">
  import { symbol } from 'latkit';
  import { record } from '@gridkit/library';
  import type { MarkDefinition } from '../domain/views.js';
  import { orderedOptions, withOption } from '../mappings/resolve.js';
  import MarkDetails, { defaultSymbol } from '../mappings/MarkDetails.svelte';
  import Icon from '../ui/Icon.svelte';
  import type { InputIssue } from './appearance-value.js';
  import type { PreferencesState } from './state.svelte.js';
  import { networkThemes, type NetworkThemeName } from './themes.js';

  let { marks, preferences, onissue }: { marks: readonly MarkDefinition[]; preferences: PreferencesState; onissue: InputIssue } = $props();
  const busShapes = { ellipse: 'Ellipse', rectangle: 'Rectangle', rounded: 'Rounded', diamond: 'Diamond', block: 'Block', none: 'Label only', symbol: 'SVG path' };
  const space = $derived(preferences.network?.space ?? preferences.site.network?.space);
  function setSpace(value: unknown) { preferences.setNetwork({ ...preferences.network, space: value }); }
  function editor(mark: MarkDefinition) {
    let options: Record<string, unknown> = { ...mark.options };
    for (const [key, value] of orderedOptions(preferences.styles[mark.id] ?? {})) options = withOption(options, key, value);
    const set = (path: string, value: unknown) => preferences.setStyle(mark.id, path, value);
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
  {@const own = editor(mark)}
  {@const name = mark.id === 'buses' ? 'Buses' : mark.id === 'branches' ? 'Branches' : mark.id}
  <details class="c-details"><summary><Icon name="chevron" />{name}</summary>
    <label class="settings-row">Visible <input type="checkbox" checked={own.options.visible !== false} onchange={e => own.set('visible', e.currentTarget.checked)} /></label>
    {#if own.kind === 'vertices'}
      {@const marker = own.options.marker}
      <!-- latkit draws an ellipse where no marker is set. -->
      <label class="settings-row">Shape <select aria-label="Bus shape"
        value={marker === undefined ? 'ellipse' : typeof marker === 'string' ? marker : record(marker)?.symbol ? 'symbol' : ''}
        onchange={e => own.set('marker', e.currentTarget.value === 'symbol' ? symbol(defaultSymbol) : e.currentTarget.value)}>
        <option value="" disabled>Custom</option>{#each Object.entries(busShapes) as [value, name] (value)}<option {value}>{name}</option>{/each}
      </select></label>
    {:else}
      <label class="settings-row">Routing <select value={own.options.route ?? 'straight'} onchange={e => own.set('route', e.currentTarget.value === 'geodesic' ? 'geodesic' : 'straight')}>
        <option value="straight">Straight</option><option value="geodesic">Geodesic</option></select></label>
      <label class="settings-row">Dashed <input type="checkbox" checked={!!own.options.dash} onchange={e => own.set('dash', e.currentTarget.checked)} /></label>
    {/if}
    <MarkDetails editor={own} labelSize={preferences.value.networkFontSize} {onissue} />
    {#if preferences.styles[mark.id]}<button type="button" onclick={() => {
      for (const path of Object.keys(preferences.styles[mark.id] ?? {})) preferences.setStyle(mark.id, path, undefined);
    }}>Reset {name.toLowerCase()}</button>{/if}
  </details>
{/each}
