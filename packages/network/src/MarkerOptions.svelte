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
  import { parse, type Issue } from './values.js';

  let { marker: style, name, onissue, onchange, onremove }: {
    marker: MarkerStyle; name: string; onissue: Issue; onchange: (change: Change<MarkerStyle>) => void; onremove: () => void;
  } = $props();
  const { marker } = $derived(style);
  function shaped(shape: keyof typeof shapes): MarkerStyle['marker'] {
    return shape === 'transformer' ? symbols.transformer : shape === 'path' ? symbols.diamond : shape;
  }
</script>

<div class="settings-group">
  <h5>{name}</h5>
  <IconButton label={'Remove ' + name.toLowerCase()} icon="remove" onclick={onremove} />
</div>
<label class="settings-row">Shape <select aria-label={name + ' shape'} value={typeof marker === 'string' ? marker : equal(marker, symbols.transformer) ? 'transformer' : 'path'}
  onchange={event => onchange({ marker: shaped(event.currentTarget.value as keyof typeof shapes) })}>
  {#each Object.entries(shapes) as [value, name] (value)}<option {value}>{name}</option>{/each}
</select></label>
{#if typeof marker === 'object'}
  <SymbolEditor {onissue} {name} {...marker} onchange={symbol => onchange({ marker: { symbol } })} />
{/if}
<div class="settings-row"><span>Position</span><ValueInput {onissue} label={name + ' Position'} parse={parse.fraction} placeholder="0 to 1" value={style.at}
  onchange={at => onchange({ at })} /></div>
<div class="settings-row"><span>Offset</span><SizeInput {onissue} label={name + ' Offset'} parse={parse.offset} initial={0} placeholder="0" value={style.offset}
  onchange={offset => onchange({ offset })} /></div>
<div class="settings-row"><span>Size</span><SizeInput {onissue} label={name + ' Size'} parse={parse.size} initial={1} placeholder="Auto" value={style.size}
  onchange={size => onchange({ size })} /></div>
<div class="settings-row"><span>Color</span><ValueInput {onissue} label={name + ' Color'} parse={parse.color} placeholder="Endpoint color" value={style.color}
  onchange={color => onchange({ color })} /></div>
<label class="settings-row">Visible <input aria-label={name + ' Visible'} type="checkbox" checked={style.visible !== false}
  onchange={event => onchange({ visible: event.currentTarget.checked })} /></label>
