<script lang="ts">
  import type { Length } from './length.js';

  let { label, value, min, max, placeholder, id, disabled = false, onchange }: {
    label: string; value: Length | undefined;
    /** What it may be in pixels. */
    min?: number | undefined; max?: number | undefined;
    /** What an empty field stands for. Without it, the field always holds a length. */
    placeholder?: string;
    id?: string; disabled?: boolean; onchange: (value: Length | undefined) => void;
  } = $props();
  const key = $props.id();
  const world = $derived(typeof value === 'object'), amount = $derived(typeof value === 'object' ? value.units : value);
  const lower = $derived(world && min ? Number.MIN_VALUE : min);
  /** Why what is typed cannot be kept. */
  let error = $state('');
  $effect(() => { void value; error = ''; });
  function check({ validity, validationMessage }: HTMLInputElement) {
    error = validity.rangeUnderflow && lower === Number.MIN_VALUE ? 'Enter more than 0.' : validationMessage;
  }
  function measured(unit: string): Length | undefined {
    // An offset starts from none, a size from one.
    if (unit === 'units') return { units: amount ?? (min === undefined ? 0 : 1) };
    return amount === undefined ? undefined : Math.min(max ?? Infinity, Math.max(min ?? -Infinity, amount));
  }
</script>

<span class="length">
  <input {id} {disabled} {placeholder} required={placeholder === undefined} aria-label={label} type="number" step="any" min={lower} max={world ? undefined : max}
    value={amount ?? ''} aria-invalid={!!error || undefined} aria-describedby={error ? key : undefined}
    oninput={({ currentTarget }) => check(currentTarget)}
    onchange={({ currentTarget: input }) => {
      check(input);
      if (!error) onchange(!input.value ? undefined : world ? { units: input.valueAsNumber } : input.valueAsNumber);
    }} />
  <select {disabled} aria-label={label + ' units'} value={world ? 'units' : 'px'} onchange={({ currentTarget }) => onchange(measured(currentTarget.value))}>
    <option value="px">px</option><option value="units">Drawing units</option>
  </select>
</span>
{#if error}<small class="c-error" id={key}>{error}</small>{/if}

<style>
  .length { display: flex; gap: var(--spacing-xs); min-width: 0; }
  input, select { min-width: 0; flex: 1; }
</style>
