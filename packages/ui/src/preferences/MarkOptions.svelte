<script lang="ts" module>
  /** The SVG path a symbol starts from: a diamond. */
  const defaultSymbol = 'M0 -1L1 0L0 1L-1 0Z';
  /** A name as a menu shows it: `top-left` as Top left. */
  const titled = (name: string) => name.charAt(0).toUpperCase() + name.slice(1).replaceAll('-', ' ');
</script>

<script lang="ts">
  import { tick } from 'svelte';
  import { symbol, type ExprInput, type Label, type Marker, type Place, type StrokeMarker } from 'latkit';
  import { record } from '@gridkit/library';
  import type { Properties } from '../domain/views.js';
  import AppearanceValue from './AppearanceValue.svelte';
  import type { InputIssue } from './appearance-value.js';
  import MarkValue from './MarkValue.svelte';
  import SymbolEditor from './SymbolEditor.svelte';
  import Icon from '../ui/Icon.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import LengthInput from '../ui/LengthInput.svelte';

  type Editor = { [K in 'vertices' | 'edges']: { kind: K; options: Properties<K> } }['vertices' | 'edges'] & {
    set(path: string, value: unknown): void;
    markerPath(index: number): string;
    addMarker(): void;
    removeMarker(index: number): void;
  };
  let { editor, labelSize, onissue }: { editor: Editor; labelSize: number; onissue: InputIssue } = $props();
  const id = $props.id(), radiusIssue = id + '-glow-radius', tintIssue = id + '-glow-tint';
  /** Clears the issue `key` names once its input goes, as AppearanceValue's do. */
  const clears = (key: string) => () => () => onissue(key);
  type MarkerEntry = Exclude<StrokeMarker, string>;
  const markerOptions = (entry: StrokeMarker): MarkerEntry => typeof entry === 'string' ? { marker: entry } : entry;
  const busShapes = { ellipse: 'Ellipse', rectangle: 'Rectangle', rounded: 'Rounded', diamond: 'Diamond', block: 'Block', none: 'Label only', symbol: 'SVG path' };
  const shapes = ['ellipse', 'rectangle', 'rounded', 'diamond'] as const;
  const places: Place[] = ['left', 'right', 'top', 'bottom', 'top-left', 'top-right', 'bottom-left', 'bottom-right'];
  const ring = 'a.55 .55 0 1 0 0 1.1a.55 .55 0 1 0 0-1.1z';
  const transformer = symbol('M0 -.9' + ring + ' M0 -.2' + ring, { stroke: 1.5 });
  const markers = $derived(editor.kind === 'edges' ? editor.options.markers ?? [] : []);
  let adder = $state<HTMLButtonElement>();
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

{#snippet glowRows()}
  <label class="settings-row">Glow <input type="checkbox" checked={!!editor.options.glow}
    onchange={event => editor.set('glow', event.currentTarget.checked ? { radius: 8 } : null)} /></label>
  {#if editor.options.glow}
    {@const glow = editor.options.glow}
    <label class="settings-row">Glow radius <span class="c-field"><input aria-label="Glow radius" type="number" min="0" max="64" step="any" value={glow.radius} {@attach clears(radiusIssue)}
      onchange={({ currentTarget }) => { const valid = currentTarget.validity.valid && Number.isFinite(currentTarget.valueAsNumber); onissue(radiusIssue, valid ? undefined : 'Use a radius from 0 to 64 pixels.'); if (valid) editor.set('glow.radius', currentTarget.valueAsNumber); }} /><span class="c-field__suffix">px</span></span></label>
    <div class="settings-row"><span>Glow opacity</span><AppearanceValue {onissue} label="Glow opacity" kind="fraction" placeholder="0.25" value={glow.opacity}
      onchange={opacity => editor.set('glow.opacity', opacity)} /></div>
    <label class="settings-row">Glow tint <input placeholder="Row color" value={glow.color ?? ''} {@attach clears(tintIssue)}
      onchange={({ currentTarget }) => { const color = currentTarget.value.trim(); if (!color || CSS.supports('color', color)) { onissue(tintIssue); editor.set('glow.color', color || null); } else onissue(tintIssue, 'Enter a CSS color.'); }} /></label>
  {/if}
{/snippet}

<label class="settings-row">Visible <input type="checkbox" checked={editor.options.visible !== false} onchange={event => editor.set('visible', event.currentTarget.checked)} /></label>
{#if editor.kind === 'vertices'}
  {@const marker = editor.options.marker}
  <!-- latkit draws an ellipse where no marker is set. -->
  <label class="settings-row">Shape <select aria-label="Bus shape"
    value={marker === undefined ? 'ellipse' : typeof marker === 'string' ? marker : record(marker)?.symbol ? 'symbol' : ''}
    onchange={event => editor.set('marker', event.currentTarget.value === 'symbol' ? symbol(defaultSymbol) : event.currentTarget.value)}>
    <option value="" disabled>Custom</option>{#each Object.entries(busShapes) as [value, name] (value)}<option {value}>{name}</option>{/each}
  </select></label>
  {#if vertexSymbol}
    <SymbolEditor {onissue} name="Bus symbol" spec={vertexSymbol} onchange={(key, value) => editor.set('marker.symbol.' + key, value)} />
  {/if}
  {@render glowRows()}
{:else}
  {@const current = editor}
  <label class="settings-row">Routing <select value={current.options.route ?? 'straight'} onchange={event => current.set('route', event.currentTarget.value === 'geodesic' ? 'geodesic' : 'straight')}>
    <option value="straight">Straight</option><option value="geodesic">Geodesic</option></select></label>
  <label class="settings-row">Dashed <input type="checkbox" checked={!!current.options.dash} onchange={event => current.set('dash', event.currentTarget.checked)} /></label>
  {@render glowRows()}
  <label class="settings-row">Edge attachment <select value={String(current.options.meet ?? 'center')} onchange={({ currentTarget }) => current.set('meet', currentTarget.value === 'nearest' ? 'nearest' : 'center')}>
    <option value="center">Center</option><option value="nearest">Nearest outline</option>
  </select></label>
  <label class="settings-row">Endpoint color transition
    <select value={transition} onchange={({ currentTarget }) => current.set('blend',
      currentTarget.value === 'auto' ? undefined : currentTarget.value === 'sharp' ? 0.5 : [0, 1])}>
      <option value="auto">Default</option><option value="sharp">Sharp change</option><option value="gradual">Gradual blend</option>
    </select>
  </label>
  {#if transition === 'sharp'}
    <div class="settings-row"><span>Change at</span><AppearanceValue {onissue} placeholder="0.5" label="Color change position" kind="fraction" value={blend} onchange={v => current.set('blend', v)} /></div>
  {:else if transition === 'gradual'}
    {#each ['Start', 'End'] as title, i (title)}
      <div class="settings-row"><span>{title}</span><AppearanceValue {onissue} placeholder={String(i)} label={'Blend ' + title} kind="fraction" value={stops[i]}
        onchange={v => current.set('blend.' + i, v)} /></div>
    {/each}
  {/if}
{/if}
{#if label.text != null}
  <label class="settings-row">Label position <select value={place} onchange={({ currentTarget }) => editor.set('label.place', places.find(side => side === currentTarget.value))}>
    <option value="">Automatic</option>
    {#each places as side (side)}<option value={side}>{titled(side)}</option>{/each}
  </select></label>
  <div class="settings-row"><span>Label size</span><LengthInput label="Label size" min={Number.MIN_VALUE} value={label.size ?? labelSize} onchange={value => editor.set('label.size', value)} /></div>
  {#each ['X', 'Y'] as axis, i (axis)}
    <div class="settings-row"><span>Label {axis} offset</span><MarkValue {onissue} kind="offset" label={'Label ' + axis + ' offset'} value={offsets[i]}
      onchange={value => editor.set('label.offset.' + i, value)} /></div>
  {/each}
{/if}
{#if editor.kind === 'edges'}
  {@const current = editor}
  <div class="settings-row"><span>Markers</span>
    <button type="button" class="add" bind:this={adder} disabled={markers.length >= 4} onclick={current.addMarker}><Icon name="add" />Add marker</button>
  </div>
  {#each markers as entry, i (i)}
    {@const path = current.markerPath(i)}
    {@const item = markerOptions(entry)}
    {@const spec = symbolOf(item.marker)}
    {@const name = 'Marker ' + (i + 1)}
    <div class="settings-group">
      <h5>{name}</h5>
      <IconButton label={'Remove ' + name.toLowerCase()} icon="remove" onclick={async () => { current.removeMarker(i); await tick(); adder?.focus(); }} />
    </div>
    <label class="settings-row">Shape <select aria-label={name + ' shape'} value={typeof item.marker === 'string' ? item.marker : JSON.stringify(item.marker) === JSON.stringify(transformer) ? 'transformer' : 'path'}
      onchange={({ currentTarget }) => current.set(path + '.marker', shape(currentTarget.value))}>
      {#each shapes as shape (shape)}<option value={shape}>{titled(shape)}</option>{/each}
      <option value="transformer">Transformer</option><option value="path">SVG path</option>
    </select></label>
    {#if spec}
      <SymbolEditor {onissue} {name} {spec} onchange={(key, value) => current.set(path + '.marker.symbol.' + key, value)} />
    {/if}
    {#each properties as property (property.key)}
      <div class="settings-row"><span>{property.title}</span>{#if property.key === 'size' || property.key === 'offset'}
        <MarkValue {onissue} label={name + ' ' + property.title} kind={property.key}
          value={item[property.key]} placeholder={property.hint} onchange={v => current.set(path + '.' + property.key, v)} />
      {:else}
        <AppearanceValue {onissue} label={name + ' ' + property.title} kind={property.kind}
          value={item[property.key]} placeholder={property.hint} onchange={v => current.set(path + '.' + property.key, v)} />
      {/if}</div>
    {/each}
  {/each}
{/if}

<style>
  .add { display: inline-flex; align-items: center; gap: var(--spacing-xs); justify-self: start; padding-inline: var(--spacing-sm); }
  .add :global(svg) { width: 14px; height: 14px; }
</style>
