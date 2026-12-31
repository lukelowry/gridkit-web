<script lang="ts">
  import type { ColormapName } from 'latkit';
  import { categoricalPalettes, palettes, type Palette } from './palettes.js';

  let { selected, diverging, categorical, css, onchange, name }: {
    selected: Palette; diverging: boolean; categorical: boolean;
    css: (palette: Palette) => string; onchange: (map: ColormapName) => void; name: string;
  } = $props();
  const labels = { sequential: 'Sequential', diverging: 'Diverging', cyclic: 'Cyclic', categorical: 'Categorical' };
  const entries = $derived([...categorical ? categoricalPalettes : [], ...palettes(diverging)]);
</script>

{#each [...new Set(entries.map(entry => entry.kind))] as kind (kind)}
  <fieldset class="c-options">
    <legend>{labels[kind]}</legend>
    {#each entries.filter(entry => entry.kind === kind) as entry (entry.name)}
      <label class="c-action"><input type="radio" {name} checked={selected === entry.name} onchange={() => onchange(entry.name)} />
        <span class="c-action__label">{entry.label}</span><i class="c-ramp" style:background={css(entry.name)}></i>
      </label>
    {/each}
  </fieldset>
{/each}

<style>
  .c-ramp { flex: none; width: 56px; }
</style>
