<script lang="ts">
  import { categoryNames } from 'workspace';
  import type { CustomColormap } from 'latkit';
  import Dialog from '../ui/Dialog.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import { colorHex } from '../ui/theme.js';

  let { label, map, numeric, onchange, onclose }: {
    label: string; map: CustomColormap; numeric: boolean; onchange: (map: CustomColormap) => void; onclose: () => void;
  } = $props();
  const values = $derived(map.colors.map((_, i) => map.values?.[i] ?? i));
  const labels = $derived(categoryNames(map));
  function change(index: number, value: string | number, label: string, color: CustomColormap['colors'][number]) {
    const next = [...values], names = [...labels], colors = [...map.colors];
    next[index] = value; names[index] = label; colors[index] = color;
    onchange({ ...map, ...(map.values && { values: next }), ...(map.categories || label !== String(value) ? { categories: names } : {}), colors });
  }
  function append() {
    if (!map.values) { change(values.length, values.length, String(values.length), '#0072b2'); return; }
    let n = values.length + 1;
    while (values.includes(numeric ? n : 'Category ' + n)) n++;
    change(values.length, numeric ? n : 'Category ' + n, numeric ? String(n) : 'Category ' + n, '#0072b2');
  }
  function remove(index: number) {
    const others = (_: unknown, i: number) => i !== index;
    onchange({ ...map, ...(map.values && { values: values.filter(others) }), ...(map.categories && { categories: labels.filter(others) }),
      colors: map.colors.filter(others) });
  }
</script>

<Dialog {label} compact {onclose}>
  {#snippet titleControls()}
    <IconButton class="append" icon="add" label="Add category" disabled={values.length >= 256} onclick={append} />
  {/snippet}
  <div class="categories">
    <span>Value</span><span>Label</span><span>Color</span><span></span>
    {#each values as value, i (i)}
      <input aria-label={'Category ' + (i+1) + ' value'} readonly={!map.values} type={numeric ? 'number' : 'text'} step="any" value={value}
        onchange={({ currentTarget: el }) => {
          const next = numeric ? el.valueAsNumber : el.value;
          if ((numeric && !Number.isFinite(next)) || values.some((v, j) => j !== i && v === next)) { el.value = String(value); return; }
          change(i, next, labels[i] === String(value) ? String(next) : labels[i]!, map.colors[i]!);
        }} />
      <input aria-label={'Category ' + (i+1) + ' label'} value={labels[i]} onchange={({ currentTarget }) => change(i, value, currentTarget.value, map.colors[i]!)} />
      <input aria-label={'Category ' + (i+1) + ' color'} type="color" value={colorHex(String(map.colors[i])) ?? '#808080'}
        oninput={({ currentTarget }) => change(i, value, labels[i]!, currentTarget.value)} />
      <IconButton icon="close" label={'Remove category ' + (i+1)} disabled={values.length === 1} onclick={() => remove(i)} />
    {/each}
  </div>
</Dialog>

<style>
  .categories { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto auto; gap: var(--spacing-xs); padding: var(--spacing-sm) var(--spacing-md) var(--spacing-md); }
  span { color: var(--color-text-3); font: var(--type-caption); }
  :global(.title-controls) > :global(.append) { margin-inline-start: auto; }
</style>
