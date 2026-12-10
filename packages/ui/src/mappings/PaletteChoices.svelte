<script lang="ts">
  import { colormaps, type Colormap, type ColormapName } from 'latkit';
  import { paletteCss, palettes, type ThemeColormap } from '@gridkit/workspace';

  let { selected, diverging = false, categorical = false, css = paletteCss, onchange, name }: {
    selected: Colormap | ThemeColormap | undefined; diverging?: boolean; categorical?: boolean;
    css?: (map: ColormapName) => string; onchange: (map: ColormapName) => void; name: string;
  } = $props();
  const labels = { sequential: 'Sequential', diverging: 'Diverging', cyclic: 'Cyclic', categorical: 'Categorical' };
  const entries = $derived([...categorical ? colormaps().filter(entry => entry.kind === 'categorical') : [], ...palettes(diverging)]);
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
