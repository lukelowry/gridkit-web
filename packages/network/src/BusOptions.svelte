<script module lang="ts">
  const shapes = { ellipse: 'Ellipse', rectangle: 'Rectangle', rounded: 'Rounded', diamond: 'Diamond', block: 'Block', none: 'Label only', symbol: 'SVG path' };
  /** The shapes latkit can glow. */
  const glowing: readonly string[] = ['ellipse', 'rectangle', 'rounded', 'block'];
</script>

<script lang="ts">
  import GlowOptions from './GlowOptions.svelte';
  import { symbols, type Change, type Style } from './styles.js';
  import SymbolEditor from './SymbolEditor.svelte';

  let { style, onchange }: { style: Style<'buses'>; onchange: (change: Change<Style<'buses'>>) => void } = $props();
  const { marker = 'ellipse' } = $derived(style), shape = $derived(typeof marker === 'string' ? marker : 'symbol');
</script>

<label class="property-row">Visible <input type="checkbox" checked={style.visible !== false} onchange={event => onchange({ visible: event.currentTarget.checked })} /></label>
<label class="property-row">Shape <select aria-label="Bus shape" value={shape}
  onchange={({ currentTarget }) => {
    const next = currentTarget.value as keyof typeof shapes;
    onchange({ marker: next === 'symbol' ? symbols.diamond : next, ...!glowing.includes(next) && { glow: undefined } });
  }}>
  {#each Object.entries(shapes) as [value, name] (value)}<option {value}>{name}</option>{/each}
</select></label>
{#if typeof marker === 'object'}
  <SymbolEditor name="Bus symbol" {...marker} onchange={symbol => onchange({ marker: { symbol } })} />
{/if}
{#if glowing.includes(shape)}<GlowOptions glow={style.glow} onchange={glow => onchange({ glow })} />{/if}
