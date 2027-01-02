<script module lang="ts">
  const shapes = { ellipse: 'Ellipse', rectangle: 'Rectangle', rounded: 'Rounded', diamond: 'Diamond', transformer: 'Transformer', path: 'SVG path' };
</script>

<script lang="ts">
  import { equal } from 'formats';
  import ColorInput from 'ui/ColorInput.svelte';
  import IconButton from 'ui/IconButton.svelte';
  import LengthInput from 'ui/LengthInput.svelte';
  import PropertyRow from 'ui/PropertyRow.svelte';
  import { symbols, type Change, type MarkerStyle } from './styles.js';
  import SymbolEditor from './SymbolEditor.svelte';
  import ValueInput from './ValueInput.svelte';
  import { parse } from './values.js';

  let { marker: style, name, color, onchange, onremove }: {
    marker: MarkerStyle; name: string;
    /** What its branch draws in, which a marker without a color takes. */
    color: string;
    onchange: (change: Change<MarkerStyle>) => void; onremove: () => void;
  } = $props();
  const id = $props.id(), { marker } = $derived(style);
  function shaped(shape: keyof typeof shapes): MarkerStyle['marker'] {
    return shape === 'transformer' ? symbols.transformer : shape === 'path' ? symbols.diamond : shape;
  }
</script>

<div class="property-heading">
  <h5>{name}</h5>
  <IconButton label={'Remove ' + name.toLowerCase()} icon="remove" onclick={onremove} />
</div>
<PropertyRow label="Shape"><select aria-label={name + ' shape'} value={typeof marker === 'string' ? marker : equal(marker, symbols.transformer) ? 'transformer' : 'path'}
  onchange={event => onchange({ marker: shaped(event.currentTarget.value as keyof typeof shapes) })}>
  {#each Object.entries(shapes) as [value, name] (value)}<option {value}>{name}</option>{/each}
</select></PropertyRow>
{#if typeof marker === 'object'}
  <SymbolEditor {name} {...marker} onchange={symbol => onchange({ marker: { symbol } })} />
{/if}
<PropertyRow label="Position"><ValueInput label={name + ' Position'} parse={parse.fraction} placeholder="0 to 1" value={style.at}
  onchange={at => onchange({ at })} /></PropertyRow>
<PropertyRow label="Offset"><LengthInput label={name + ' Offset'} placeholder="0" value={style.offset}
  onchange={offset => onchange({ offset })} /></PropertyRow>
<PropertyRow label="Size"><LengthInput label={name + ' Size'} min={0} placeholder="Auto" value={style.size}
  onchange={size => onchange({ size })} /></PropertyRow>
<PropertyRow label="Color" {id}><ColorInput {id} label={name + ' Color'} unset={color} placeholder="Branch color" value={style.color}
  onchange={color => onchange({ color })} /></PropertyRow>
<PropertyRow label="Visible"><input aria-label={name + ' Visible'} type="checkbox" checked={style.visible !== false}
  onchange={event => onchange({ visible: event.currentTarget.checked })} /></PropertyRow>
