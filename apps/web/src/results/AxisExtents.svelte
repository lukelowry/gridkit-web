<script lang="ts">
  import type { TimeRange } from 'solver';
  import RangeFields from '../ui/RangeFields.svelte';

  let { range, onchange, label = 'Extents', autoLabel = 'Whole simulation' }: { label?: string; autoLabel?: string; range: TimeRange | null | undefined; onchange: (range: TimeRange | null) => void } = $props();
  const id = $props.id();
  let fixing = $state(false);
  const fixed = $derived(fixing || !!range);
</script>

<fieldset class="c-options">
  <legend>{label}</legend>
  <label class="c-action"><input type="radio" name={id + '-extents'} checked={!fixed} onchange={() => {
    fixing = false; onchange(null);
  }} />{autoLabel}</label>
  <label class="c-action"><input type="radio" name={id + '-extents'} checked={fixed} onchange={() => { fixing = true; }} />Fixed</label>
  {#if fixed}<RangeFields {range} {onchange} />{/if}
</fieldset>
