<script lang="ts">
  import { record } from '@gridkit/library';
  import type { Label } from 'latkit';
  import type { MarkDefinition, MappingOptions } from '../domain/views.js';
  import { withOption } from '../mappings/resolve.js';
  import MarkDetails from '../mappings/MarkDetails.svelte';
  import type { InputIssue } from './appearance-value.js';
  import type { PreferencesState } from './state.svelte.js';
  import { networkThemes, type NetworkThemeName } from './themes.js';

  let { marks, preferences, onissue }: { marks: readonly MarkDefinition[]; preferences: PreferencesState; onissue: InputIssue } = $props();
  const space = $derived(preferences.network?.space ?? preferences.site.network?.space);
  function setSpace(value: unknown) { preferences.setNetwork({ ...preferences.network, space: value }); }
  function editor(mark: MarkDefinition) {
    let options: Record<string, unknown> = { ...mark.options };
    for (const [key, value] of Object.entries(preferences.styles[mark.id] ?? {})) options = withOption(options, key, value);
    const set = <K extends keyof MappingOptions>(key: K, value: Required<MappingOptions>[K] | undefined) => preferences.setStyle(mark.id, key, value);
    return { ...mark, options, set } as MarkDefinition & { set: typeof set };
  }
</script>

<!-- A theme writes the settings and styles below; once any is changed, none is chosen. -->
<label class="property-row">Theme
  <select aria-label="Network theme" value={preferences.networkTheme ?? ''} onchange={event => preferences.setTheme(event.currentTarget.value as NetworkThemeName)}>
    <option value="" disabled>Custom</option>{#each Object.keys(networkThemes) as name (name)}<option value={name}>{name}</option>{/each}
  </select>
</label>
<label class="property-row">Coordinates
  <select aria-label="Coordinates" value={space === 'plane' || record(space)?.plane ? 'plane' : space === undefined ? '' : 'earth'}
    onchange={event => setSpace(event.currentTarget.value || undefined)}>
    <option value="">Automatic</option><option value="plane">Network layout</option><option value="earth">Geographic</option>
  </select>
</label>
{#if space === 'plane' || record(space)?.plane}
  <label class="property-row">Drawing Y axis
    <select aria-label="Drawing Y axis" value={record(record(space)?.plane)?.y ?? 'up'} onchange={event => setSpace({ plane: { ...record(record(space)?.plane), y: event.currentTarget.value } })}>
      <option value="up">Up</option><option value="down">Down</option>
    </select>
  </label>
{/if}
{#each marks as mark (mark.id)}
  {@const own = editor(mark)}
  <details class="c-details"><summary>{mark.id === 'buses' ? 'Buses' : mark.id === 'branches' ? 'Branches' : mark.id}</summary>
    <label class="property-row">Visible <input type="checkbox" checked={own.options.visible !== false} onchange={e => own.set('visible', e.currentTarget.checked)} /></label>
    {#if own.kind === 'vertices'}
      <label class="property-row">Shape <select value={typeof own.options.marker === 'string' ? own.options.marker : ''}
        onchange={e => own.set('marker', e.currentTarget.value as 'ellipse' | 'rectangle' | 'rounded' | 'diamond' | 'block')}>
        <option value="" disabled>Custom</option>{#each ['ellipse', 'rectangle', 'rounded', 'diamond', 'block'] as shape (shape)}<option value={shape}>{shape}</option>{/each}
      </select></label>
    {:else}
      <label class="property-row">Routing <select value={own.options.route ?? 'straight'} onchange={e => own.set('route', e.currentTarget.value === 'geodesic' ? 'geodesic' : 'straight')}>
        <option value="straight">Straight</option><option value="geodesic">Geodesic</option></select></label>
      <label class="property-row">Dashed <input type="checkbox" checked={!!own.options.dash} onchange={e => own.set('dash', e.currentTarget.checked)} /></label>
    {/if}
    <MarkDetails editor={own} labelSize={preferences.value.networkFontSize} {onissue} onlabel={(label: Label) => own.set('label', label)} />
    {#if preferences.styles[mark.id]}<button type="button" onclick={() => {
      for (const path of Object.keys(preferences.styles[mark.id] ?? {})) preferences.setStyle(mark.id, path, undefined);
    }}>Restore appearance</button>{/if}
  </details>
{/each}
