<script lang="ts">
  import { tick } from 'svelte';
  import Icon from 'ui/Icon.svelte';
  import PropertyRow from 'ui/PropertyRow.svelte';
  import GlowOptions from './GlowOptions.svelte';
  import MarkerOptions from './MarkerOptions.svelte';
  import { changed, mostMarkers, type Change, type Style } from './styles.js';
  import ValueInput from './ValueInput.svelte';
  import { parse } from './values.js';

  let { style, color, onchange }: {
    style: Style<'branches'>;
    /** What the branches draw in. */
    color: string;
    onchange: (change: Change<Style<'branches'>>) => void;
  } = $props();
  const { blend, markers = [] } = $derived(style);
  const transitions = { default: undefined, sharp: 0.5, gradual: [0, 1] as [number, number] };
  let adder: HTMLButtonElement;
</script>

<PropertyRow label="Visible"><input type="checkbox" checked={style.visible !== false} onchange={event => onchange({ visible: event.currentTarget.checked })} /></PropertyRow>
<PropertyRow label="Routing"><select value={style.route ?? 'straight'} onchange={event => onchange({ route: event.currentTarget.value as 'straight' | 'geodesic' })}>
  <option value="straight">Straight</option><option value="geodesic">Geodesic</option></select></PropertyRow>
<PropertyRow label="Dashed"><input type="checkbox" checked={!!style.dash} onchange={event => onchange({ dash: event.currentTarget.checked })} /></PropertyRow>
<GlowOptions name="Branch" {color} glow={style.glow} onchange={glow => onchange({ glow })} />
<PropertyRow label="Edge attachment"><select value={style.meet ?? 'center'} onchange={event => onchange({ meet: event.currentTarget.value as 'center' | 'nearest' })}>
  <option value="center">Center</option><option value="nearest">Nearest outline</option>
</select></PropertyRow>
<PropertyRow label="Endpoint color transition">
  <select value={blend === undefined ? 'default' : typeof blend === 'number' ? 'sharp' : 'gradual'}
    onchange={event => onchange({ blend: transitions[event.currentTarget.value as keyof typeof transitions] })}>
    <option value="default">Default</option><option value="sharp">Sharp change</option><option value="gradual">Gradual blend</option>
  </select>
</PropertyRow>
{#if typeof blend === 'number'}
  <PropertyRow label="Change at"><ValueInput placeholder="0.5" label="Color change position" parse={parse.fraction} value={blend}
    onchange={blend => onchange({ blend })} /></PropertyRow>
{:else if blend}
  {#each ['Start', 'End'] as title, i (title)}
    <PropertyRow label={title}><ValueInput placeholder={String(i)} label={'Blend ' + title} parse={parse.fraction} value={blend[i]}
      onchange={(at = i) => onchange({ blend: i ? [blend[0], at] : [at, blend[1]] })} /></PropertyRow>
  {/each}
{/if}
<div class="property-row"><span>Markers</span>
  <button type="button" class="add" bind:this={adder} disabled={markers.length >= mostMarkers}
    onclick={() => onchange({ markers: [...markers, { marker: 'rectangle', at: 0.5 }] })}><Icon name="add" />Add marker</button>
</div>
{#each markers as marker, i (i)}
  <MarkerOptions {marker} {color} name={'Marker ' + (i + 1)} onchange={next => onchange({ markers: markers.with(i, changed(marker, next)) })}
    onremove={async () => { onchange({ markers: markers.toSpliced(i, 1) }); await tick(); adder.focus(); }} />
{/each}

<style>
  .add { display: inline-flex; align-items: center; gap: var(--spacing-xs); justify-self: start; padding-inline: var(--spacing-sm); }
  .add :global(svg) { width: 14px; height: 14px; }
</style>
