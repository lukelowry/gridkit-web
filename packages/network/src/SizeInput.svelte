<script lang="ts">
  import type { Length } from 'ui';
  import ValueInput from './ValueInput.svelte';
  import type { Issue } from './values.js';

  let { label, value, parse, initial, placeholder, onissue, onchange }: {
    label: string; value: Length | undefined; parse: (text: string) => number;
    /** Its amount in the drawing's units, where it had none in pixels. */
    initial: number;
    placeholder: string; onissue: Issue; onchange: (value: Length | undefined) => void;
  } = $props();
  const units = $derived(typeof value === 'object'), amount = $derived(typeof value === 'object' ? value.units : value);
</script>

<span class="value">
  <ValueInput {label} {parse} {placeholder} {onissue} value={amount} onchange={next => onchange(units && next !== undefined ? { units: next } : next)} />
  <select aria-label={label + ' units'} value={units ? 'units' : 'px'}
    onchange={({ currentTarget }) => onchange(currentTarget.value === 'units' ? { units: amount ?? initial } : amount)}>
    <option value="px">px</option><option value="units">Drawing units</option>
  </select>
</span>

<style>
  .value { display: flex; gap: var(--spacing-xs); min-width: 0; }
  select { flex: 1; min-width: 0; }
</style>
