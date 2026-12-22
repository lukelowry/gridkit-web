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

{#snippet field(label: string, get: () => number | undefined, set: (value: number | undefined) => void)}
  <label class="c-field">
    <input type="number" aria-label={label} title={label} placeholder={label} step="any" {min} {max} bind:value={get, set} onchange={apply}
      onkeydown={event => { if (event.key === 'Enter') apply(); }} aria-invalid={!!issue || undefined} />
    {#if unit}<span class="c-field__suffix">{unit}</span>{/if}
  </label>
{/snippet}

<div class="scale-range">
  {@render field('Minimum', () => low, value => { low = value; })}
  {@render field('Maximum', () => high, value => { high = value; })}
</div>
{#if issue}<span class="c-options__label" role="status">{issue}</span>{/if}
