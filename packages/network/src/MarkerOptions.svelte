<script module lang="ts">
  const shapes = { ellipse: 'Ellipse', rectangle: 'Rectangle', rounded: 'Rounded', diamond: 'Diamond', transformer: 'Transformer', path: 'SVG path' };
</script>

<script lang="ts">
  import { equal } from 'formats';
  import IconButton from 'ui/IconButton.svelte';
  import SizeInput from './SizeInput.svelte';
  import { symbols, type Change, type MarkerStyle } from './styles.js';
  import SymbolEditor from './SymbolEditor.svelte';
  import ValueInput from './ValueInput.svelte';
  import { parse } from './values.js';

  let { marker: style, name, onchange, onremove }: {
    marker: MarkerStyle; name: string; onchange: (change: Change<MarkerStyle>) => void; onremove: () => void;
  } = $props();
  const { marker } = $derived(style);
  function shaped(shape: keyof typeof shapes): MarkerStyle['marker'] {
    return shape === 'transformer' ? symbols.transformer : shape === 'path' ? symbols.diamond : shape;
  }
</script>

<div class="property-heading">
  <h5>{name}</h5>
  <IconButton label={'Remove ' + name.toLowerCase()} icon="remove" onclick={onremove} />
</div>
<label class="property-row">Shape <select aria-label={name + ' shape'} value={typeof marker === 'string' ? marker : equal(marker, symbols.transformer) ? 'transformer' : 'path'}
  onchange={event => onchange({ marker: shaped(event.currentTarget.value as keyof typeof shapes) })}>
  {#each Object.entries(shapes) as [value, name] (value)}<option {value}>{name}</option>{/each}
</select></label>
{#if typeof marker === 'object'}
  <SymbolEditor {name} {...marker} onchange={symbol => onchange({ marker: { symbol } })} />
{/if}
<div class="property-row"><span>Position</span><ValueInput label={name + ' Position'} parse={parse.fraction} placeholder="0 to 1" value={style.at}
  onchange={at => onchange({ at })} /></div>
<div class="property-row"><span>Offset</span><SizeInput label={name + ' Offset'} parse={parse.offset} initial={0} placeholder="0" value={style.offset}
  onchange={offset => onchange({ offset })} /></div>
<div class="property-row"><span>Size</span><SizeInput label={name + ' Size'} parse={parse.size} initial={1} placeholder="Auto" value={style.size}
  onchange={size => onchange({ size })} /></div>
<div class="property-row"><span>Color</span><ValueInput label={name + ' Color'} parse={parse.color} placeholder="Endpoint color" value={style.color}
  onchange={color => onchange({ color })} /></div>
<label class="property-row">Visible <input aria-label={name + ' Visible'} type="checkbox" checked={style.visible !== false}
  onchange={event => onchange({ visible: event.currentTarget.checked })} /></label>
