<script lang="ts">
  let { range, unit = '', min, max, onchange }: {
    range: readonly [number, number] | null | undefined; unit?: string;
    min?: number | undefined; max?: number | undefined; onchange: (range: [number, number]) => void;
  } = $props();
  let low = $derived(range?.[0]), high = $derived(range?.[1]);
  const issue = $derived.by(() => {
    if (low === undefined || high === undefined) return '';
    if (min !== undefined && low < min) return 'Minimum must be at least ' + min + unit + '.';
    if (max !== undefined && high > max) return 'Maximum cannot exceed ' + max + unit + '.';
    if (high <= low || !Number.isFinite(high - low)) return 'Maximum must exceed minimum.';
    return '';
  });
  function apply() {
    if (!issue && low !== undefined && high !== undefined && (low !== range?.[0] || high !== range?.[1]))
      onchange([low, high]);
  }
</script>

<div class="scale-range">
  <label>Minimum
    <span class="c-field">
      <input type="number" aria-label="Minimum" step="any" {min} {max} bind:value={low} onchange={apply}
        onkeydown={event => { if (event.key === 'Enter') apply(); }} aria-invalid={!!issue || undefined} />
      {#if unit}<span class="c-field__suffix">{unit}</span>{/if}
    </span>
  </label>
  <label>Maximum
    <span class="c-field">
      <input type="number" aria-label="Maximum" step="any" {min} {max} bind:value={high} onchange={apply}
        onkeydown={event => { if (event.key === 'Enter') apply(); }} aria-invalid={!!issue || undefined} />
      {#if unit}<span class="c-field__suffix">{unit}</span>{/if}
    </span>
  </label>
</div>
{#if issue}<span class="c-options__label" role="status">{issue}</span>{/if}

<style>
  label { display: grid; min-width: 0; gap: var(--spacing-xs); font: var(--type-label); }
</style>
