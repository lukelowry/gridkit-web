<script lang="ts">
  import { untrack } from 'svelte';
  import type { TimeRange } from '@gridkit/solver';

  let { range, onchange, label = 'Bounds', autoLabel = 'Auto' }: { label?: string; autoLabel?: string; range: TimeRange | null | undefined; onchange: (range: TimeRange | null) => void } = $props();
  const id = $props.id();
  let fixing = $state(false);
  const fixed = $derived(fixing || !!range);
  let low = $state<number>(), high = $state<number>();
  const invalid = $derived(low !== undefined && high !== undefined && high <= low);
  $effect(() => {
    const bounds = range;
    untrack(() => { low = bounds?.[0]; high = bounds?.[1]; });
  });
  function bounds() {
    if (low !== undefined && high !== undefined && high > low) onchange([low, high]);
  }
</script>

<fieldset class="c-options">
  <legend>{label}</legend>
  <label class="c-action"><input type="radio" name={id + '-bounds'} checked={!fixed} onchange={() => {
    fixing = false; low = high = undefined; onchange(null);
  }} />{autoLabel}</label>
  <label class="c-action"><input type="radio" name={id + '-bounds'} checked={fixed} onchange={() => { fixing = true; }} />Fixed</label>
  {#if fixed}
    <div class="scale-range">
      <span class="c-field"><input type="number" aria-label="Minimum" step="any" bind:value={low} onchange={bounds} aria-invalid={invalid || undefined} /></span>
      <span class="c-field"><input type="number" aria-label="Maximum" step="any" bind:value={high} onchange={bounds} aria-invalid={invalid || undefined} /></span>
    </div>
    {#if invalid}<span class="c-options__label" role="status">Maximum must exceed minimum.</span>{/if}
  {/if}
</fieldset>
