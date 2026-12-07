<script lang="ts" module>
  /** The SVG path a symbol starts from: a diamond. */
  export const defaultSymbol = 'M0 -1L1 0L0 1L-1 0Z';
  /** A name as a menu shows it: `top-left` as Top left. */
  export const titled = (name: string) => name.charAt(0).toUpperCase() + name.slice(1).replaceAll('-', ' ');
</script>

<script lang="ts">
  import { symbol, type ExprInput, type Label, type Marker, type Place, type StrokeMarker } from 'latkit';
  import type { Properties } from '../domain/views.js';
  import AppearanceValue from '../preferences/AppearanceValue.svelte';
  import type { InputIssue } from '../preferences/appearance-value.js';
  import MarkValue from './MarkValue.svelte';
  import SymbolEditor from './SymbolEditor.svelte';
  import Icon from '../ui/Icon.svelte';
  import LengthInput from '../ui/LengthInput.svelte';

  type Editor = { [K in 'vertices' | 'edges']: { kind: K; options: Properties<K> } }['vertices' | 'edges'] & {
    set(path: string, value: unknown): void;
    markerPath(index: number): string;
    addMarker(): void;
    removeMarker(index: number): void;
  };
  let { editor, labelSize, onissue }: { editor: Editor; labelSize: number; onissue: InputIssue } = $props();
  let open = $state(false);
  type MarkerEntry = Exclude<StrokeMarker, string>;
  const markerOptions = (entry: StrokeMarker): MarkerEntry => typeof entry === 'string' ? { marker: entry } : entry;
  const shapes = ['ellipse', 'rectangle', 'rounded', 'diamond'] as const;
  const places: Place[] = ['left', 'right', 'top', 'bottom', 'top-left', 'top-right', 'bottom-left', 'bottom-right'];
  const ring = 'a.55 .55 0 1 0 0 1.1a.55 .55 0 1 0 0-1.1z';
  const transformer = symbol('M0 -.9' + ring + ' M0 -.2' + ring, { stroke: 1.5 });
  const markers = $derived(editor.kind === 'edges' ? editor.options.markers ?? [] : []);
  type LabelStyle = Extract<Label, { text: ExprInput }>;
  const label = $derived.by((): LabelStyle => {
    const value = editor.options.label;
    return value && typeof value === 'object' && 'text' in value ? value : { text: value ?? null };
  });
  const place = $derived(label.place ?? '');
  const offsets = $derived(label.offset ?? [0, 0]);
  function symbolOf(marker: Marker | null | undefined) {
    return marker && typeof marker === 'object' && 'symbol' in marker ? marker.symbol : null;
  }
  const vertexSymbol = $derived(editor.kind === 'vertices' ? symbolOf(editor.options.marker) : null);
  function shape(value: string): Marker {
    if (value === 'transformer') return transformer;
    if (value === 'path') return symbol(defaultSymbol);
    return shapes.find(shape => shape === value) ?? 'rectangle';
  }
  const blend = $derived(editor.kind === 'edges' ? editor.options.blend : undefined);
  const transition = $derived(blend == null ? 'auto' : Array.isArray(blend) ? 'gradual' : 'sharp');
  const stops = $derived(Array.isArray(blend) ? blend : [0, 1] as const);
  const properties = [
    { key: 'at', title: 'Position', kind: 'fraction', hint: '0 to 1' },
    { key: 'offset', title: 'Offset', kind: 'offset', hint: '0' },
    { key: 'size', title: 'Size', kind: 'size', hint: 'Auto' },
    { key: 'color', title: 'Color', kind: 'color', hint: 'Endpoint color' },
    { key: 'visible', title: 'Visible', kind: 'visible', hint: 'true' },
  ] as const;
</script>

<details class="c-details mark-details" bind:open>
  <summary><Icon name="chevron" />{editor.kind === 'vertices' ? 'Symbol and label' : 'Branch symbols and labels'}</summary>
  {#if open}
    {@const current = editor}
    <label class="property-row">Mark glow <input type="checkbox" checked={!!current.options.glow}
      onchange={event => { onissue('Glow radius'); onissue('Glow tint'); onissue('Glow opacity'); current.set('glow', event.currentTarget.checked ? { radius: 8 } : null); }} /></label>
    {#if current.options.glow}
      {@const glow = current.options.glow}
      <label class="property-row">Glow radius (px) <input type="number" min="0" max="64" step="any" value={glow.radius}
        onchange={({ currentTarget }) => { const valid = currentTarget.validity.valid && Number.isFinite(currentTarget.valueAsNumber); onissue('Glow radius', valid ? undefined : 'Use a radius from 0 to 64 pixels.'); if (valid) current.set('glow.radius', currentTarget.valueAsNumber); }} /></label>
      <div class="property-row"><span class="property-label">Glow opacity</span><AppearanceValue {onissue} label="Glow opacity" kind="fraction" placeholder="0.25" value={glow.opacity}
        onchange={opacity => current.set('glow.opacity', opacity)} /></div>
      <label class="property-row">Glow tint <input placeholder="Row color" value={glow.color ?? ''}
        onchange={({ currentTarget }) => { const color = currentTarget.value.trim(); if (!color || CSS.supports('color', color)) { onissue('Glow tint'); current.set('glow.color', color || null); } else onissue('Glow tint', 'Enter a CSS color.'); }} /></label>
    {/if}
    {#if current.kind === 'vertices'}
      {#if vertexSymbol}
        <SymbolEditor {onissue} name="Bus symbol" spec={vertexSymbol} onchange={(key, value) => current.set('marker.symbol.' + key, value)} />
      {/if}
    {:else}
      <label class="property-row">Edge attachment <select value={String(current.options.meet ?? 'center')} onchange={({ currentTarget }) => current.set('meet', currentTarget.value === 'nearest' ? 'nearest' : 'center')}>
        <option value="center">Center</option><option value="nearest">Nearest outline</option>
      </select></label>
      <label class="property-row">Endpoint color transition
        <select value={transition} onchange={({ currentTarget }) => current.set('blend',
          currentTarget.value === 'auto' ? undefined : currentTarget.value === 'sharp' ? 0.5 : [0, 1])}>
          <option value="auto">Default</option><option value="sharp">Sharp change</option><option value="gradual">Gradual blend</option>
        </select>
      </label>
      {#if transition === 'sharp'}
        <div class="property-row"><span class="property-label">Change at</span><AppearanceValue {onissue} placeholder="0.5" label="Color change position" kind="fraction" value={blend} onchange={v => current.set('blend', v)} /></div>
      {:else if transition === 'gradual'}
        {#each ['Start', 'End'] as title, i (title)}
          <div class="property-row"><span class="property-label">{title}</span><AppearanceValue {onissue} placeholder={String(i)} label={'Blend ' + title} kind="fraction" value={stops[i]}
            onchange={v => current.set('blend.' + i, v)} /></div>
        {/each}
      {/if}
      {#each markers as entry, i (i)}
        {@const path = current.markerPath(i)}
        {@const item = markerOptions(entry)}
        {@const spec = symbolOf(item.marker)}
        <fieldset><legend>Branch marker {i + 1}</legend>
          <label class="property-row">Shape <select value={typeof item.marker === 'string' ? item.marker : JSON.stringify(item.marker) === JSON.stringify(transformer) ? 'transformer' : 'path'}
            onchange={({ currentTarget }) => current.set(path + '.marker', shape(currentTarget.value))}>
            {#each shapes as shape (shape)}<option value={shape}>{titled(shape)}</option>{/each}
            <option value="transformer">Transformer</option><option value="path">SVG path</option>
          </select></label>
          {#if spec}
            <SymbolEditor {onissue} name={'Marker ' + (i + 1)} {spec} onchange={(key, value) => current.set(path + '.marker.symbol.' + key, value)} />
          {/if}
          {#each properties as property (property.key)}
            <div class="property-row"><span class="property-label">{property.title}</span>{#if property.key === 'size' || property.key === 'offset'}
              <MarkValue {onissue} label={'Marker ' + (i + 1) + ' ' + property.title} kind={property.key}
                value={item[property.key]} placeholder={property.hint} onchange={v => current.set(path + '.' + property.key, v)} />
            {:else}
              <AppearanceValue {onissue} label={'Marker ' + (i + 1) + ' ' + property.title} kind={property.kind}
                value={item[property.key]} placeholder={property.hint} onchange={v => current.set(path + '.' + property.key, v)} />
            {/if}</div>
          {/each}
          <button type="button" onclick={() => current.removeMarker(i)}>Remove marker</button>
        </fieldset>
      {/each}
      <button type="button" disabled={markers.length >= 4} onclick={current.addMarker}>Add branch marker</button>
    {/if}
    {#if label.text != null}
      <label class="property-row">Label position <select value={place} onchange={({ currentTarget }) => current.set('label.place', places.find(side => side === currentTarget.value))}>
        <option value="">Automatic</option>
        {#each places as side (side)}<option value={side}>{titled(side)}</option>{/each}
      </select></label>
      <div class="property-row"><span class="property-label">Label size</span><LengthInput label="Label size" min={Number.MIN_VALUE} value={label.size ?? labelSize} onchange={value => current.set('label.size', value)} /></div>
      {#each ['X', 'Y'] as axis, i (axis)}
        <div class="property-row"><span class="property-label">{axis} offset</span><MarkValue {onissue} kind="offset" label={'Label ' + axis + ' offset'} value={offsets[i]}
          onchange={value => current.set('label.offset.' + i, value)} /></div>
      {/each}
    {/if}
  {/if}
</details>

<style>
  .mark-details { margin: var(--spacing-sm) 0; }
  .property-row > :is(select, input:not([type="checkbox"])) { width: 100%; min-width: 0; }
  fieldset { margin-block: var(--spacing-sm); padding: var(--spacing-sm); border: 1px solid var(--color-border); }
</style>
